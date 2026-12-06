import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { getConfig } from "./config";
import { log, logRaw, showLog } from "./log";
import { runFile, runShell } from "./runner";

export const LAST_RESULTS_KEY = "patchproof.lastResults";

export type StepStatus = "ok" | "issues" | "skipped" | "not-installed" | "error";

export interface Finding {
  tool: "semgrep" | "ruff";
  /** Absolute file path. */
  file: string;
  /** 1-based line / column. */
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  rule: string;
  message: string;
  severity: "error" | "warning" | "info";
}

export interface ToolResult {
  status: StepStatus;
  findings: Finding[];
  note: string;
}

export interface TestResult {
  status: StepStatus;
  command: string;
  exitCode: number | null;
  passed: number;
  failed: number;
  errors: number;
  skipped: number;
  summary: string;
  failures: string[];
  outputTail: string;
}

export interface DeepScanResult {
  kind: "deep";
  timestamp: string;
  project: string;
  userRequest: string;
  gitNote: string;
  changedFiles: string[];
  diffStat: string;
  semgrep: ToolResult;
  ruff: ToolResult;
  tests: TestResult;
}

const GIT_TIMEOUT = 30_000;
const SEMGREP_TIMEOUT = 300_000;
const RUFF_TIMEOUT = 120_000;
const PYTEST_TIMEOUT = 600_000;

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

function tail(text: string, maxLines: number): string {
  const all = text.split(/\r?\n/);
  return all.slice(Math.max(0, all.length - maxLines)).join("\n").trim();
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// ---------- git ----------

interface ChangeSet {
  isRepo: boolean;
  /** Paths relative to the workspace folder. */
  files: string[];
  diffStat: string;
  note: string;
}

async function getChangedFiles(cwd: string): Promise<ChangeSet> {
  const check = await runFile("git", ["rev-parse", "--is-inside-work-tree"], cwd, GIT_TIMEOUT);
  if (check.notFound) {
    return { isRepo: false, files: [], diffStat: "", note: "git is not installed; scanning the whole workspace." };
  }
  if (check.code !== 0) {
    return { isRepo: false, files: [], diffStat: "", note: "Not a git repository; scanning the whole workspace." };
  }

  let note = "Changes since last commit (HEAD) plus untracked files.";
  let tracked: string[];
  let diffStat = "";
  const diff = await runFile("git", ["diff", "--relative", "--name-only", "HEAD"], cwd, GIT_TIMEOUT);
  if (diff.code === 0) {
    tracked = lines(diff.stdout);
    const stat = await runFile("git", ["diff", "--relative", "--stat", "HEAD"], cwd, GIT_TIMEOUT);
    diffStat = stat.code === 0 ? stat.stdout.trim() : "";
  } else {
    // No commits yet: treat every tracked/staged file as changed.
    const all = await runFile("git", ["ls-files", "--cached"], cwd, GIT_TIMEOUT);
    tracked = lines(all.stdout);
    note = "Repository has no commits yet; treating all files as changed.";
  }
  const untracked = await runFile("git", ["ls-files", "--others", "--exclude-standard"], cwd, GIT_TIMEOUT);

  const files = Array.from(new Set([...tracked, ...lines(untracked.stdout)]))
    .map((f) => f.replace(/^"|"$/g, ""))
    .filter((f) => isFile(path.join(cwd, f))); // drops deleted files
  return { isRepo: true, files, diffStat, note };
}

// ---------- semgrep ----------

interface SemgrepJson {
  results?: Array<{
    check_id?: string;
    path?: string;
    start?: { line?: number; col?: number };
    end?: { line?: number; col?: number };
    extra?: { message?: string; severity?: string };
  }>;
  errors?: Array<{ message?: string; type?: unknown }>;
}

function semgrepSeverity(s: string | undefined): Finding["severity"] {
  const v = (s ?? "").toUpperCase();
  if (v === "ERROR" || v === "HIGH" || v === "CRITICAL") {
    return "error";
  }
  if (v === "WARNING" || v === "MEDIUM") {
    return "warning";
  }
  return "info";
}

async function runSemgrep(cwd: string, targets: string[]): Promise<ToolResult> {
  if (targets.length === 0) {
    return { status: "skipped", findings: [], note: "No changed files to scan." };
  }
  const args = ["scan", "--config", "p/default", "--json", "--quiet", "--metrics", "off", ...targets];
  log(`Semgrep: running on ${targets.length === 1 && targets[0] === "." ? "whole workspace" : `${targets.length} file(s)`}...`);
  const res = await runFile("semgrep", args, cwd, SEMGREP_TIMEOUT);
  if (res.notFound) {
    return { status: "not-installed", findings: [], note: "Semgrep is not installed (pip install semgrep)." };
  }
  if (res.timedOut) {
    return { status: "error", findings: [], note: `Semgrep timed out after ${SEMGREP_TIMEOUT / 1000}s.` };
  }
  let parsed: SemgrepJson;
  try {
    parsed = JSON.parse(res.stdout) as SemgrepJson;
  } catch {
    return { status: "error", findings: [], note: `Semgrep failed (exit ${res.code}): ${tail(res.stderr, 5)}` };
  }
  const findings: Finding[] = (parsed.results ?? []).map((r) => ({
    tool: "semgrep",
    file: path.resolve(cwd, r.path ?? ""),
    line: r.start?.line ?? 1,
    column: r.start?.col ?? 1,
    endLine: r.end?.line ?? r.start?.line ?? 1,
    endColumn: r.end?.col ?? r.start?.col ?? 1,
    rule: r.check_id ?? "semgrep",
    message: (r.extra?.message ?? "").trim(),
    severity: semgrepSeverity(r.extra?.severity),
  }));
  const errCount = parsed.errors?.length ?? 0;
  const note = errCount > 0 ? `${errCount} file(s) could not be fully parsed by Semgrep.` : "";
  return { status: findings.length > 0 ? "issues" : "ok", findings, note };
}

// ---------- ruff ----------

interface RuffJsonItem {
  code?: string | null;
  message?: string;
  filename?: string;
  location?: { row?: number; column?: number };
  end_location?: { row?: number; column?: number };
}

async function runRuff(cwd: string, targets: string[]): Promise<ToolResult> {
  if (targets.length === 0) {
    return { status: "skipped", findings: [], note: "No changed Python files." };
  }
  const ruffArgs = ["check", "--output-format", "json", "--no-cache", "--exit-zero", ...targets];
  log(`Ruff: running on ${targets.length === 1 && targets[0] === "." ? "whole workspace" : `${targets.length} Python file(s)`}...`);
  let res = await runFile("ruff", ruffArgs, cwd, RUFF_TIMEOUT);
  if (res.notFound) {
    log("Ruff: 'ruff' not on PATH, trying 'python -m ruff'...");
    res = await runFile("python", ["-m", "ruff", ...ruffArgs], cwd, RUFF_TIMEOUT);
    if (res.notFound || /No module named ruff/i.test(res.stderr)) {
      return { status: "not-installed", findings: [], note: "Ruff is not installed (pip install ruff)." };
    }
  }
  if (res.timedOut) {
    return { status: "error", findings: [], note: `Ruff timed out after ${RUFF_TIMEOUT / 1000}s.` };
  }
  let items: RuffJsonItem[];
  try {
    items = JSON.parse(res.stdout || "[]") as RuffJsonItem[];
  } catch {
    return { status: "error", findings: [], note: `Ruff failed (exit ${res.code}): ${tail(res.stderr, 5)}` };
  }
  const findings: Finding[] = items.map((i) => ({
    tool: "ruff",
    file: path.resolve(cwd, i.filename ?? ""),
    line: i.location?.row ?? 1,
    column: i.location?.column ?? 1,
    endLine: i.end_location?.row ?? i.location?.row ?? 1,
    endColumn: i.end_location?.column ?? i.location?.column ?? 1,
    rule: i.code ?? "syntax-error",
    message: i.message ?? "",
    severity: i.code ? "warning" : "error",
  }));
  return { status: findings.length > 0 ? "issues" : "ok", findings, note: "" };
}

// ---------- pytest ----------

function countOf(summary: string, word: RegExp): number {
  const m = summary.match(new RegExp(`(\\d+) ${word.source}`));
  return m ? parseInt(m[1], 10) : 0;
}

async function runTests(cwd: string, command: string): Promise<TestResult> {
  log(`Tests: running "${command}"...`);
  const res = await runShell(command, cwd, PYTEST_TIMEOUT);
  const combined = `${res.stdout}\n${res.stderr}`;
  const base: TestResult = {
    status: "error",
    command,
    exitCode: res.code,
    passed: 0,
    failed: 0,
    errors: 0,
    skipped: 0,
    summary: "",
    failures: [],
    outputTail: tail(combined, 40),
  };
  if (res.notFound || /No module named pytest/i.test(combined)) {
    return { ...base, status: "not-installed", summary: "pytest (or python) is not installed." };
  }
  if (res.timedOut) {
    return { ...base, summary: `Tests timed out after ${PYTEST_TIMEOUT / 1000}s.` };
  }

  const all = combined.split(/\r?\n/).map((l) => l.trim());
  const summaryLine =
    [...all].reverse().find((l) => /\d+ (passed|failed|errors?|skipped)|no tests ran/.test(l)) ?? "";
  const summary = summaryLine.replace(/^=+\s*|\s*=+$/g, "");
  const failures = all.filter((l) => /^(FAILED|ERROR) /.test(l));
  const counts = {
    passed: countOf(summary, /passed/),
    failed: countOf(summary, /failed/),
    errors: countOf(summary, /errors?/),
    skipped: countOf(summary, /skipped/),
  };

  let status: StepStatus;
  switch (res.code) {
    case 0:
      status = "ok";
      break;
    case 1:
      status = "issues";
      break;
    case 5:
      status = "skipped";
      break;
    default:
      status = "error";
  }
  const finalSummary =
    res.code === 5 ? "No tests were found." : summary || `Test command exited with code ${res.code}.`;
  return { ...base, ...counts, status, summary: finalSummary, failures };
}

// ---------- reporting ----------

function toDiagnostics(collection: vscode.DiagnosticCollection, findings: Finding[]): void {
  const byFile = new Map<string, vscode.Diagnostic[]>();
  for (const f of findings) {
    const start = new vscode.Position(Math.max(0, f.line - 1), Math.max(0, f.column - 1));
    let end = new vscode.Position(Math.max(0, f.endLine - 1), Math.max(0, f.endColumn - 1));
    if (end.isBeforeOrEqual(start)) {
      end = start.translate(0, 1);
    }
    const severity =
      f.severity === "error"
        ? vscode.DiagnosticSeverity.Error
        : f.severity === "warning"
          ? vscode.DiagnosticSeverity.Warning
          : vscode.DiagnosticSeverity.Information;
    const d = new vscode.Diagnostic(new vscode.Range(start, end), f.message || f.rule, severity);
    d.source = `PatchProof (${f.tool})`;
    d.code = f.rule;
    const list = byFile.get(f.file) ?? [];
    list.push(d);
    byFile.set(f.file, list);
  }
  for (const [file, diags] of byFile) {
    collection.set(vscode.Uri.file(file), diags);
  }
}

function toolLine(name: string, r: ToolResult): string {
  const label =
    r.status === "issues" ? `${r.findings.length} finding(s)` : r.status === "ok" ? "no findings" : r.status;
  return `${name}: ${label}${r.note ? ` — ${r.note}` : ""}`;
}

function writeReport(r: DeepScanResult, cwd: string): void {
  const rel = (f: string) => path.relative(cwd, f) || f;
  const out: string[] = [];
  out.push("");
  out.push("==================== PatchProof Deep Scan ====================");
  out.push(`Project:        ${r.project}`);
  out.push(`You asked:      ${r.userRequest}`);
  out.push(`Git:            ${r.gitNote}`);
  out.push(`Changed files:  ${r.changedFiles.length}`);
  for (const f of r.changedFiles) {
    out.push(`  - ${f}`);
  }
  if (r.diffStat) {
    out.push("", "Diff stat:", r.diffStat);
  }
  out.push("", toolLine("Security (Semgrep)", r.semgrep));
  for (const f of r.semgrep.findings) {
    out.push(`  [${f.severity}] ${rel(f.file)}:${f.line}  ${f.rule}`);
    out.push(`      ${f.message.replace(/\s+/g, " ")}`);
  }
  out.push("", toolLine("Lint (Ruff)", r.ruff));
  for (const f of r.ruff.findings) {
    out.push(`  ${rel(f.file)}:${f.line}:${f.column}  ${f.rule}  ${f.message}`);
  }
  out.push("", `Tests: ${r.tests.status} — ${r.tests.summary}`);
  for (const f of r.tests.failures) {
    out.push(`  ${f}`);
  }
  if (r.tests.status === "error" || r.tests.status === "issues") {
    out.push("", "Test output (last lines):", r.tests.outputTail);
  }
  out.push("===============================================================", "");
  logRaw(out.join("\n"));
}

// ---------- entry point ----------

let running = false;

/**
 * Deep Scan: finds all changed files (git), runs Semgrep + Ruff on them and runs the
 * configured pytest command. Results go to the output channel, the Problems panel
 * and workspaceState ("patchproof.lastResults").
 */
export async function runDeepScan(
  context: vscode.ExtensionContext,
  diagnostics: vscode.DiagnosticCollection,
  userRequest: string
): Promise<DeepScanResult | undefined> {
  if (running) {
    void vscode.window.showInformationMessage("PatchProof: a Deep Scan is already running.");
    return undefined;
  }
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    log("Deep Scan aborted: no workspace folder open.");
    void vscode.window.showErrorMessage("PatchProof: open a folder before running a Deep Scan.");
    return undefined;
  }
  const cwd = folder.uri.fsPath;
  const cfg = getConfig();
  running = true;
  log(`Deep Scan started in ${cwd}. Request: "${userRequest}"`);

  try {
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "PatchProof Deep Scan", cancellable: false },
      async (progress) => {
        progress.report({ message: "Finding changed files..." });
        const changes = await getChangedFiles(cwd);
        log(`Git: ${changes.note} ${changes.files.length} changed file(s).`);

        const semgrepTargets = changes.isRepo ? changes.files : ["."];
        const ruffTargets = changes.isRepo ? changes.files.filter((f) => /\.pyi?$/i.test(f)) : ["."];

        progress.report({ message: "Running Semgrep (security)...", increment: 10 });
        const semgrep = cfg.runSemgrep
          ? await runSemgrep(cwd, semgrepTargets)
          : { status: "skipped" as const, findings: [], note: "Disabled in settings (patchproof.runSemgrep)." };
        log(toolLine("Semgrep", semgrep));

        progress.report({ message: "Running Ruff (lint)...", increment: 30 });
        const ruff = cfg.runRuff
          ? await runRuff(cwd, ruffTargets)
          : { status: "skipped" as const, findings: [], note: "Disabled in settings (patchproof.runRuff)." };
        log(toolLine("Ruff", ruff));

        progress.report({ message: "Running tests...", increment: 20 });
        const tests = await runTests(cwd, cfg.pytestCommand);
        log(`Tests: ${tests.status} — ${tests.summary}`);

        const r: DeepScanResult = {
          kind: "deep",
          timestamp: new Date().toISOString(),
          project: cfg.projectName,
          userRequest,
          gitNote: changes.note,
          changedFiles: changes.files,
          diffStat: changes.diffStat,
          semgrep,
          ruff,
          tests,
        };
        return r;
      }
    );

    diagnostics.clear();
    toDiagnostics(diagnostics, [...result.semgrep.findings, ...result.ruff.findings]);
    await context.workspaceState.update(LAST_RESULTS_KEY, result);
    writeReport(result, cwd);
    log("Deep Scan finished; results saved.");

    const parts = [
      `${result.semgrep.findings.length} security`,
      `${result.ruff.findings.length} lint`,
      `tests: ${result.tests.status === "issues" ? `${result.tests.failed + result.tests.errors} failing` : result.tests.status}`,
    ];
    const hasProblems =
      result.semgrep.findings.length > 0 || result.ruff.findings.length > 0 || result.tests.status === "issues";
    const message = `PatchProof Deep Scan: ${result.changedFiles.length} changed file(s) — ${parts.join(", ")}.`;
    const show = hasProblems ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    void show(message, "Show details", "Open Problems").then((choice) => {
      if (choice === "Show details") {
        showLog();
      } else if (choice === "Open Problems") {
        void vscode.commands.executeCommand("workbench.actions.view.problems");
      }
    });
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log(`Deep Scan failed: ${msg}`);
    void vscode.window.showErrorMessage(`PatchProof Deep Scan failed: ${msg}`);
    return undefined;
  } finally {
    running = false;
  }
}
