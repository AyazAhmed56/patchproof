import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { getKey, promptConnect } from "./auth";
import { getConfig } from "./config";
import { changedFiles, diffForFile, fullDiff, gitInfo } from "./git";
import { languageForId, languageForPath } from "./languages";
import { log } from "./log";
import { getUserRequest } from "./request";
import { createEntry } from "./state";
import { pytestNotRun, runTests, testsNotRun, type TestRun } from "./tests";
import { runCommand, runShellCommand, warnNotInstalled } from "./tools";
import type { EslintResult, GitInfo, LintToolResult, ScanFile, ScanRequest, ScanResponse } from "./types";
import { showScanResult } from "./ui";

export type { Category, Finding, ScanResponse, Severity } from "./types";

const RUFF_TIMEOUT = 20_000;
const SEMGREP_TIMEOUT = 60_000;
const ESLINT_TIMEOUT = 60_000;
const SERVER_TIMEOUT = 90_000;

/** "retry" = server said 429; the scheduler re-runs the scan once after a minute. */
type ScanOutcome = "done" | "retry";

/** Called with every successful server response. */
export function onScanResult(
  result: ScanResponse,
  workspaceFolder: vscode.WorkspaceFolder,
  payload: ScanRequest,
  snapshots: Map<string, string>,
  manual: boolean
): void {
  const count = Array.isArray(result.findings) ? result.findings.length : 0;
  log(`Scan result for "${workspaceFolder.name}": verdict=${result.verdict ?? "(none)"}, findings=${count}`);
  const entry = createEntry({
    result,
    folderPath: workspaceFolder.uri.fsPath,
    userRequest: payload.user_request,
    git: payload.git,
    files: payload.files.map((f) => f.path),
    snapshots,
  });
  void showScanResult(entry, manual);
}

// ---------- tools ----------

function notRun(error: string): LintToolResult {
  return { ran: false, results: [], errors: [], error };
}

async function runRuff(cwd: string, files: string[]): Promise<LintToolResult> {
  if (!getConfig().runRuff) {
    return notRun("disabled in settings");
  }
  if (files.length === 0) {
    return notRun("no Python files");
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
  // Python-only scans keep the Python rule set; mixed languages use Semgrep's default rule set.
  const config = files.every((f) => languageForPath(f) === "python") ? "p/python" : "p/default";
  log(`Running semgrep (${config}) on ${files.length} file(s)...`);
  const res = await runCommand("semgrep", ["--config", config, "--json", "--quiet", ...files], cwd, SEMGREP_TIMEOUT);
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

const ESLINT_CONFIGS = [
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  "eslint.config.mts",
  "eslint.config.cts",
  ".eslintrc",
  ".eslintrc.js",
  ".eslintrc.cjs",
  ".eslintrc.json",
  ".eslintrc.yml",
  ".eslintrc.yaml",
];

function projectUsesEslint(cwd: string): boolean {
  if (ESLINT_CONFIGS.some((f) => fs.existsSync(path.join(cwd, f)))) {
    return true;
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, "package.json"), "utf8")) as Record<string, unknown>;
    const deps = { ...(pkg.dependencies as object | undefined), ...(pkg.devDependencies as object | undefined) };
    return "eslintConfig" in pkg || "eslint" in deps;
  } catch {
    return false;
  }
}

/** ESLint on JS/TS files, only when the project has an eslint config or eslint in package.json. */
async function runEslint(cwd: string, files: string[]): Promise<EslintResult | undefined> {
  const targets = files.filter((f) => {
    const l = languageForPath(f);
    return l === "javascript" || l === "typescript";
  });
  if (targets.length === 0 || !projectUsesEslint(cwd)) {
    return undefined;
  }
  const quoted = targets.map((f) => `"${f.replace(/"/g, '\\"')}"`).join(" ");
  log(`Running eslint on ${targets.length} file(s)...`);
  const res = await runShellCommand(`npx --no-install eslint --format json ${quoted}`, cwd, ESLINT_TIMEOUT);
  const out = res.stdout.trim();
  if (!out.startsWith("[")) {
    log(`eslint did not run (exit ${res.code}): ${res.stderr.trim().slice(0, 300)}`);
    return undefined;
  }
  return { tool: "eslint", output: out };
}

// ---------- server ----------

type PostResult =
  | { kind: "ok"; result: ScanResponse }
  | { kind: "unauthorized"; detail: string }
  | { kind: "rate_limited" }
  | { kind: "error" };

async function postScan(payload: ScanRequest, key: string): Promise<PostResult> {
  const { apiUrl } = getConfig();
  const url = `${apiUrl}/api/scan`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERVER_TIMEOUT);
  log(`POST ${url} (${payload.files.length} file(s), diff ${payload.git_diff.length} chars)`);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PatchProof-Key": key },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    if (res.status === 401) {
      let detail = "Your PatchProof key was not accepted.";
      try {
        const body = JSON.parse(text) as { detail?: unknown };
        if (body.detail) {
          detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
        }
      } catch {
        // keep default
      }
      log(`Server returned 401: ${detail}`);
      return { kind: "unauthorized", detail };
    }
    if (res.status === 429) {
      log("Server returned 429 (too many scans).");
      return { kind: "rate_limited" };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    return { kind: "ok", result: JSON.parse(text) as ScanResponse };
  } catch (err) {
    const msg = err instanceof Error ? (err.name === "AbortError" ? "timed out after 90 s" : err.message) : String(err);
    log(`Server request failed: ${msg}`);
    void vscode.window.showErrorMessage(
      `PatchProof: could not reach the server at ${apiUrl}. Check the patchproof.apiUrl setting.`
    );
    return { kind: "error" };
  } finally {
    clearTimeout(timer);
  }
}

async function send(
  payload: ScanRequest,
  key: string,
  folder: vscode.WorkspaceFolder,
  snapshots: Map<string, string>,
  manual: boolean
): Promise<ScanOutcome> {
  const res = await postScan(payload, key);
  if (res.kind === "ok") {
    onScanResult(res.result, folder, payload, snapshots, manual);
  } else if (res.kind === "unauthorized") {
    promptConnect(`PatchProof: ${res.detail}`);
  } else if (res.kind === "rate_limited") {
    void vscode.window.showWarningMessage("Too many scans, PatchProof will try again in a minute.");
    return "retry";
  }
  return "done";
}

let warnedNoKeyOnSave = false;

/** Returns the key, or shows "Connect your PatchProof account to scan." and returns undefined. */
async function requireKey(manual: boolean): Promise<string | undefined> {
  const key = await getKey();
  if (key) {
    return key;
  }
  log("No PatchProof key stored; scan not sent.");
  // On save, say it once per session to avoid a pop-up on every save.
  if (manual || !warnedNoKeyOnSave) {
    warnedNoKeyOnSave = warnedNoKeyOnSave || !manual;
    promptConnect("Connect your PatchProof account to scan.");
  }
  return undefined;
}

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

// ---------- scans ----------

/** Quick scan of one saved file inside the workspace. Tests only if patchproof.runTestsOnSave. */
export async function quickScan(
  context: vscode.ExtensionContext,
  document: vscode.TextDocument,
  manual: boolean
): Promise<ScanOutcome> {
  const cfg = getConfig();
  const language = languageForId(document.languageId);
  if (!language || !cfg.languages.includes(language)) {
    log(`Quick scan skipped: ${document.fileName} (${document.languageId}) is not an enabled language.`);
    if (manual) {
      void vscode.window.showInformationMessage(
        "PatchProof: this file's language is not enabled (see the patchproof.languages setting)."
      );
    }
    return "done";
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder || document.uri.scheme !== "file") {
    log(`Quick scan skipped: ${document.fileName} is not inside a workspace folder.`);
    return "done";
  }
  const key = await requireKey(manual);
  if (!key) {
    return "done";
  }
  const cwd = folder.uri.fsPath;
  const rel = toPosix(path.relative(cwd, document.uri.fsPath));
  const userRequest = await getUserRequest(context);
  log(`Quick scan started: ${rel}`);

  let outcome: ScanOutcome = "done";
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "PatchProof: checking scope, packages and security...",
    },
    async () => {
      const content = document.getText();
      const pyTargets = language === "python" ? [rel] : [];
      const [git_diff, git, ruff, semgrep, lint] = await Promise.all([
        diffForFile(cwd, rel),
        gitInfo(cwd),
        runRuff(cwd, pyTargets),
        runSemgrep(cwd, [rel]),
        runEslint(cwd, [rel]),
      ]);
      const testRun: TestRun = cfg.runTestsOnSave
        ? await runTests(cwd, [rel], false)
        : { tests: testsNotRun(), pytest: pytestNotRun() };
      const payload = buildPayload(cfg.projectName, userRequest, [{ path: rel, content, language }], git_diff, git, {
        ruff,
        semgrep,
        lint,
        testRun,
      });
      outcome = await send(payload, key, folder, new Map([[path.normalize(document.uri.fsPath), content]]), manual);
    }
  );
  log(`Quick scan finished: ${rel}`);
  return outcome;
}

/** Deep scan of all changed files in the enabled languages plus the test run. */
export async function deepScan(context: vscode.ExtensionContext): Promise<ScanOutcome> {
  const active = vscode.window.activeTextEditor?.document.uri;
  const folder =
    (active && vscode.workspace.getWorkspaceFolder(active)) || vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    log("Deep scan skipped: no workspace folder open.");
    void vscode.window.showErrorMessage("PatchProof: open a folder before running a Deep Scan.");
    return "done";
  }
  const key = await requireKey(true);
  if (!key) {
    return "done";
  }
  const cwd = folder.uri.fsPath;
  const cfg = getConfig();
  const userRequest = await getUserRequest(context);
  log(`Deep scan started in ${cwd}`);

  let outcome: ScanOutcome = "done";
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "PatchProof: checking scope, packages and security...and running your tests",
    },
    async () => {
      const changed = await changedFiles(cwd, cfg.languages);
      log(`Changed files (${changed.length}): ${changed.join(", ") || "(none)"}`);
      const files: ScanFile[] = [];
      const snapshots = new Map<string, string>();
      for (const f of changed) {
        const abs = path.join(cwd, f);
        const language = languageForPath(f);
        if (!language) {
          continue;
        }
        try {
          const content = fs.readFileSync(abs, "utf8");
          files.push({ path: toPosix(f), content, language });
          snapshots.set(path.normalize(abs), content);
        } catch (err) {
          log(`Could not read ${f}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const targets = files.map((f) => f.path);
      const pyTargets = files.filter((f) => f.language === "python").map((f) => f.path);
      const [git_diff, git, ruff, semgrep, lint, testRun] = await Promise.all([
        fullDiff(cwd),
        gitInfo(cwd),
        runRuff(cwd, pyTargets),
        runSemgrep(cwd, targets),
        runEslint(cwd, targets),
        runTests(cwd, targets, true),
      ]);
      const payload = buildPayload(cfg.projectName, userRequest, files, git_diff, git, {
        ruff,
        semgrep,
        lint,
        testRun,
      });
      outcome = await send(payload, key, folder, snapshots, true);
    }
  );
  log("Deep scan finished.");
  return outcome;
}

function buildPayload(
  project_name: string,
  user_request: string,
  files: ScanFile[],
  git_diff: string,
  git: GitInfo | undefined,
  t: { ruff: LintToolResult; semgrep: LintToolResult; lint: EslintResult | undefined; testRun: TestRun }
): ScanRequest {
  const payload: ScanRequest = {
    source: "extension",
    project_name,
    user_request,
    files,
    git_diff,
    tool_results: { ruff: t.ruff, semgrep: t.semgrep, pytest: t.testRun.pytest, tests: t.testRun.tests },
  };
  if (git) {
    payload.git = git;
  }
  if (t.lint) {
    payload.tool_results.lint = t.lint;
  }
  return payload;
}

// ---------- scheduling: one scan at a time, only the latest queued one runs next ----------

type ScanJob = () => Promise<ScanOutcome | void>;
let running = false;
let pending: { job: ScanJob; label: string; retried: boolean } | undefined;

/** Runs the job now, or (if a scan is running) queues it, replacing any earlier queued job. */
export function enqueueScan(job: ScanJob, label: string, retried = false): void {
  if (running) {
    log(`A scan is running; queued: ${label} (replaces any earlier queued scan).`);
    pending = { job, label, retried };
    return;
  }
  running = true;
  void (async () => {
    let next: typeof pending = { job, label, retried };
    while (next) {
      const current: NonNullable<typeof pending> = next;
      try {
        const outcome = await current.job();
        if (outcome === "retry" && !current.retried) {
          log(`Will retry ${current.label} in 60 s.`);
          setTimeout(() => enqueueScan(current.job, current.label, true), 60_000);
        }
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

/** On-save trigger: only when PatchProof is on and scanOnSave is set; debounced 2 s per file. */
export function scheduleQuickScanOnSave(context: vscode.ExtensionContext, document: vscode.TextDocument): void {
  const cfg = getConfig();
  const language = languageForId(document.languageId);
  if (!cfg.enabled || !cfg.scanOnSave || !language || !cfg.languages.includes(language)) {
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
        return quickScan(context, doc, false);
      }, `quick scan of ${path.basename(uri.fsPath)}`);
    }, 2000)
  );
}
