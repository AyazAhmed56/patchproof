import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { getConfig } from "./config";
import { changedPythonFiles, diffForFile, fullDiff } from "./git";
import { log } from "./log";
import { getUserRequest } from "./request";
import { runCommand, runShellCommand, warnNotInstalled } from "./tools";
import { showScanResult } from "./ui";

const RUFF_TIMEOUT = 20_000;
const SEMGREP_TIMEOUT = 60_000;
const PYTEST_TIMEOUT = 120_000;
const SERVER_TIMEOUT = 90_000;
const PYTEST_OUTPUT_CHARS = 4000;

// ---------- payload types (mirror the server's /api/scan request) ----------

export interface ScanFile {
  path: string;
  content: string;
}

export interface LintToolResult {
  ran: boolean;
  /** Parsed JSON output: ruff = array of diagnostics, semgrep = its "results" array. */
  results: unknown[];
  /** Semgrep's "errors" array (ruff: always empty). */
  errors: unknown[];
  error: string;
}

export interface PytestResult {
  ran: boolean;
  passed: number;
  failed: number;
  failed_tests: string[];
  output: string;
  exit_code: number | null;
}

export interface ScanRequest {
  source: "extension";
  project_name: string;
  user_request: string;
  files: ScanFile[];
  git_diff: string;
  tool_results: {
    ruff: LintToolResult;
    semgrep: LintToolResult;
    pytest: PytestResult;
  };
}

export type Verdict = "safe" | "needs_review" | "unsafe";
export type Category = "scope" | "hallucination" | "regression" | "security" | "dependency";
export type Severity = "critical" | "high" | "medium" | "low";

export interface Finding {
  id: string;
  category: Category;
  severity: Severity;
  file: string;
  /** 1-based, or null when the finding is not tied to a line. */
  line: number | null;
  title: string;
  explanation: string;
  suggested_fix: string;
}

/** Response of POST /api/scan. */
export interface ScanResponse {
  scan_id: string;
  report_url: string;
  verdict: Verdict;
  summary: string;
  scope: {
    status: "in_scope" | "out_of_scope" | "unknown";
    summary: string;
    out_of_scope_files: string[];
  };
  findings: Finding[];
  correction_prompt: string;
  counts: { critical: number; high: number; medium: number; low: number };
}

/** Called with every successful server response. */
export function onScanResult(
  result: ScanResponse,
  workspaceFolder: vscode.WorkspaceFolder,
  scannedFiles: string[],
  manual: boolean
): void {
  const count = Array.isArray(result.findings) ? result.findings.length : 0;
  log(`Scan result for "${workspaceFolder.name}": verdict=${result.verdict ?? "(none)"}, findings=${count}`);
  showScanResult(result, workspaceFolder, scannedFiles, manual);
}

// ---------- tools ----------

function notRun(error: string): LintToolResult {
  return { ran: false, results: [], errors: [], error };
}

function pytestNotRun(): PytestResult {
  return { ran: false, passed: 0, failed: 0, failed_tests: [], output: "", exit_code: null };
}

async function runRuff(cwd: string, files: string[]): Promise<LintToolResult> {
  if (!getConfig().runRuff) {
    return notRun("disabled in settings");
  }
  if (files.length === 0) {
    return notRun("no files");
  }
  log(`Running ruff on ${files.length} file(s)...`);
  const res = await runCommand("ruff", ["check", "--output-format", "json", ...files], cwd, RUFF_TIMEOUT);
  if (res.notInstalled) {
    warnNotInstalled("ruff");
    return notRun("not installed");
  }
  try {
    const parsed = JSON.parse(res.stdout || "[]") as unknown;
    const results = Array.isArray(parsed) ? parsed : [];
    log(`ruff: ${results.length} issue(s).`);
    return { ran: true, results, errors: [], error: "" };
  } catch {
    log(`ruff failed (exit ${res.code}): ${res.stderr.trim()}`);
    return { ran: true, results: [], errors: [], error: res.stderr.trim().slice(0, 2000) };
  }
}

async function runSemgrep(cwd: string, files: string[]): Promise<LintToolResult> {
  if (!getConfig().runSemgrep) {
    return notRun("disabled in settings");
  }
  if (files.length === 0) {
    return notRun("no files");
  }
  log(`Running semgrep on ${files.length} file(s)...`);
  const res = await runCommand("semgrep", ["--config", "p/python", "--json", "--quiet", ...files], cwd, SEMGREP_TIMEOUT);
  if (res.notInstalled) {
    warnNotInstalled("semgrep");
    return notRun("not installed");
  }
  try {
    const parsed = JSON.parse(res.stdout) as { results?: unknown[]; errors?: unknown[] };
    const results = Array.isArray(parsed.results) ? parsed.results : [];
    const errors = Array.isArray(parsed.errors) ? parsed.errors : [];
    log(`semgrep: ${results.length} finding(s), ${errors.length} error(s).`);
    return { ran: true, results, errors, error: "" };
  } catch {
    log(`semgrep failed (exit ${res.code}): ${res.stderr.trim()}`);
    return { ran: true, results: [], errors: [], error: res.stderr.trim().slice(0, 2000) };
  }
}

function lastNumberBefore(text: string, word: RegExp): number {
  const matches = Array.from(text.matchAll(new RegExp(`(\\d+) ${word.source}\\b`, "g")));
  const last = matches[matches.length - 1];
  return last ? parseInt(last[1], 10) : 0;
}

async function runPytest(cwd: string): Promise<PytestResult> {
  const command = getConfig().pytestCommand;
  log(`Running tests: ${command}`);
  const res = await runShellCommand(command, cwd, PYTEST_TIMEOUT);
  const combined = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ""}`;
  if (res.notInstalled || /No module named pytest/i.test(combined)) {
    warnNotInstalled("pytest");
    return pytestNotRun();
  }

  // Use the final summary line so "error" in test output doesn't skew the counts.
  const allLines = combined.split(/\r?\n/);
  const summary =
    [...allLines].reverse().find((l) => /\d+ (passed|failed|errors?)\b/.test(l)) ?? "";
  const passed = lastNumberBefore(summary, /passed/);
  const failed = lastNumberBefore(summary, /failed/) + lastNumberBefore(summary, /errors?/);
  const failed_tests = allLines
    .filter((l) => l.startsWith("FAILED "))
    .map((l) => l.slice("FAILED ".length).split(" - ")[0].trim());

  log(`pytest: ${passed} passed, ${failed} failed/errors (exit ${res.code}).`);
  return {
    ran: true,
    passed,
    failed,
    failed_tests,
    output: combined.slice(-PYTEST_OUTPUT_CHARS),
    exit_code: res.code,
  };
}

// ---------- server ----------

async function postScan(payload: ScanRequest): Promise<ScanResponse | undefined> {
  const { apiUrl } = getConfig();
  const url = `${apiUrl}/api/scan`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERVER_TIMEOUT);
  log(`POST ${url} (${payload.files.length} file(s), diff ${payload.git_diff.length} chars)`);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    return JSON.parse(text) as ScanResponse;
  } catch (err) {
    const msg = err instanceof Error ? (err.name === "AbortError" ? "timed out after 90 s" : err.message) : String(err);
    log(`Server request failed: ${msg}`);
    void vscode.window.showErrorMessage(
      `PatchProof: could not reach the server at ${apiUrl}. Check the patchproof.apiUrl setting.`
    );
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function finish(payload: ScanRequest, folder: vscode.WorkspaceFolder, manual: boolean): Promise<void> {
  const result = await postScan(payload);
  if (result) {
    onScanResult(
      result,
      folder,
      payload.files.map((f) => f.path),
      manual
    );
  }
}

// ---------- scans ----------

/** Quick scan of one saved Python file inside the workspace. No pytest. */
export async function quickScan(
  context: vscode.ExtensionContext,
  document: vscode.TextDocument,
  manual: boolean
): Promise<void> {
  if (document.languageId !== "python") {
    log(`Quick scan skipped: ${document.fileName} is not a Python file.`);
    return;
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder || document.uri.scheme !== "file") {
    log(`Quick scan skipped: ${document.fileName} is not inside a workspace folder.`);
    return;
  }
  const cwd = folder.uri.fsPath;
  const rel = path.relative(cwd, document.uri.fsPath).split(path.sep).join("/");
  const userRequest = await getUserRequest(context);
  const cfg = getConfig();
  log(`Quick scan started: ${rel}`);

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "PatchProof: checking scope, packages and security...",
    },
    async () => {
      const [git_diff, ruff, semgrep] = await Promise.all([
        diffForFile(cwd, rel),
        runRuff(cwd, [rel]),
        runSemgrep(cwd, [rel]),
      ]);
      await finish(
        {
          source: "extension",
          project_name: cfg.projectName,
          user_request: userRequest,
          files: [{ path: rel, content: document.getText() }],
          git_diff,
          tool_results: { ruff, semgrep, pytest: pytestNotRun() },
        },
        folder,
        manual
      );
    }
  );
  log(`Quick scan finished: ${rel}`);
}

/** Deep scan of all changed Python files plus the test run. */
export async function deepScan(context: vscode.ExtensionContext): Promise<void> {
  const active = vscode.window.activeTextEditor?.document.uri;
  const folder =
    (active && vscode.workspace.getWorkspaceFolder(active)) || vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    log("Deep scan skipped: no workspace folder open.");
    void vscode.window.showErrorMessage("PatchProof: open a folder before running a Deep Scan.");
    return;
  }
  const cwd = folder.uri.fsPath;
  const userRequest = await getUserRequest(context);
  const cfg = getConfig();
  log(`Deep scan started in ${cwd}`);

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "PatchProof: checking scope, packages and security...and running your tests",
    },
    async () => {
      const changed = await changedPythonFiles(cwd);
      log(`Changed Python files (${changed.length}): ${changed.join(", ") || "(none)"}`);
      const files: ScanFile[] = [];
      for (const f of changed) {
        try {
          files.push({ path: f.split(path.sep).join("/"), content: fs.readFileSync(path.join(cwd, f), "utf8") });
        } catch (err) {
          log(`Could not read ${f}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const targets = files.map((f) => f.path);
      const [git_diff, ruff, semgrep, pytest] = await Promise.all([
        fullDiff(cwd),
        runRuff(cwd, targets),
        runSemgrep(cwd, targets),
        runPytest(cwd),
      ]);
      await finish(
        {
          source: "extension",
          project_name: cfg.projectName,
          user_request: userRequest,
          files,
          git_diff,
          tool_results: { ruff, semgrep, pytest },
        },
        folder,
        true
      );
    }
  );
  log("Deep scan finished.");
}

// ---------- scheduling: one scan at a time, only the latest queued one runs next ----------

type ScanJob = () => Promise<void>;
let running = false;
let pending: ScanJob | undefined;

/** Runs the job now, or (if a scan is running) queues it, replacing any earlier queued job. */
export function enqueueScan(job: ScanJob, label: string): void {
  if (running) {
    log(`A scan is running; queued: ${label} (replaces any earlier queued scan).`);
    pending = job;
    return;
  }
  running = true;
  void (async () => {
    let next: ScanJob | undefined = job;
    while (next) {
      try {
        await next();
      } catch (err) {
        log(`Scan error: ${err instanceof Error ? err.message : String(err)}`);
      }
      next = pending;
      pending = undefined;
    }
    running = false;
  })();
}

const saveTimers = new Map<string, NodeJS.Timeout>();

/** On-save trigger: debounced 2 s per file. */
export function scheduleQuickScanOnSave(context: vscode.ExtensionContext, document: vscode.TextDocument): void {
  if (!getConfig().scanOnSave || document.languageId !== "python") {
    return;
  }
  const key = document.uri.toString();
  const existing = saveTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }
  saveTimers.set(
    key,
    setTimeout(() => {
      saveTimers.delete(key);
      const uri = document.uri;
      enqueueScan(async () => {
        const doc = await vscode.workspace.openTextDocument(uri);
        await quickScan(context, doc, false);
      }, `quick scan of ${path.basename(uri.fsPath)}`);
    }, 2000)
  );
}
