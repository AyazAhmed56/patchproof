import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { getConfig } from "./config";
import { log } from "./log";
import type { Category, Finding, ScanResponse, Severity } from "./scan";

const CATEGORY_LABEL: Record<Category, string> = {
  scope: "Scope",
  hallucination: "Hallucination",
  regression: "Regression",
  security: "Security",
  dependency: "Dependency",
};

const GROUPS: Array<{ category: Category; title: string }> = [
  { category: "scope", title: "Out of scope" },
  { category: "hallucination", title: "Hallucinations" },
  { category: "regression", title: "Regressions" },
  { category: "security", title: "Security" },
  { category: "dependency", title: "Dependencies" },
];

const COPIED_MESSAGE = "Correction prompt copied. Paste it into your AI assistant.";

let diagnostics: vscode.DiagnosticCollection | undefined;
let statusBar: vscode.StatusBarItem | undefined;
let panel: vscode.WebviewPanel | undefined;
let lastResult: ScanResponse | undefined;
let lastFolder: vscode.WorkspaceFolder | undefined;

/** Creates the diagnostic collection and the status bar item. Call once from activate(). */
export function initUi(context: vscode.ExtensionContext): void {
  diagnostics = vscode.languages.createDiagnosticCollection("patchproof");
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.text = "$(shield) PatchProof";
  statusBar.tooltip = "PatchProof: Show last results";
  statusBar.command = "patchproof.showResults";
  statusBar.show();
  context.subscriptions.push(diagnostics, statusBar);
  log("Status bar item and diagnostics created.");
}

// ---------- helpers ----------

function resolveFile(folder: vscode.WorkspaceFolder, file: string): string | undefined {
  if (!file) {
    return undefined;
  }
  const full = path.isAbsolute(file) ? file : path.resolve(folder.uri.fsPath, file);
  try {
    return fs.statSync(full).isFile() ? full : undefined;
  } catch {
    return undefined;
  }
}

function lineRange(fullPath: string, line: number | null): vscode.Range {
  let lines: string[] = [""];
  try {
    lines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/);
  } catch {
    // fall back to a single empty line
  }
  const idx = Math.min(Math.max(0, (line ?? 1) - 1), Math.max(0, lines.length - 1));
  return new vscode.Range(idx, 0, idx, (lines[idx] ?? "").length);
}

function toSeverity(s: Severity): vscode.DiagnosticSeverity {
  if (s === "critical" || s === "high") {
    return vscode.DiagnosticSeverity.Error;
  }
  return s === "medium" ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
}

function issueCount(r: ScanResponse): number {
  return Array.isArray(r.findings) ? r.findings.length : 0;
}

// ---------- 1. diagnostics ----------

function updateDiagnostics(r: ScanResponse, folder: vscode.WorkspaceFolder, scannedFiles: string[]): void {
  if (!diagnostics) {
    return;
  }
  for (const f of scannedFiles) {
    diagnostics.delete(vscode.Uri.file(path.resolve(folder.uri.fsPath, f)));
  }
  const byFile = new Map<string, vscode.Diagnostic[]>();
  let panelOnly = 0;
  for (const f of r.findings ?? []) {
    const full = resolveFile(folder, f.file);
    if (!full) {
      panelOnly++;
      continue;
    }
    const label = CATEGORY_LABEL[f.category] ?? String(f.category);
    const d = new vscode.Diagnostic(
      lineRange(full, f.line),
      `[${label}] ${f.title}: ${f.explanation}`,
      toSeverity(f.severity)
    );
    d.source = "PatchProof";
    const list = byFile.get(full) ?? [];
    list.push(d);
    byFile.set(full, list);
  }
  for (const [file, list] of byFile) {
    diagnostics.set(vscode.Uri.file(file), list);
  }
  log(`Diagnostics: ${issueCount(r) - panelOnly} inline, ${panelOnly} only in the results panel (file not found).`);
}

// ---------- 2. status bar ----------

function updateStatusBar(r: ScanResponse): void {
  if (!statusBar) {
    return;
  }
  const n = issueCount(r);
  let text: string;
  statusBar.backgroundColor = undefined;
  if (r.verdict === "safe") {
    text = "$(shield) PatchProof: Safe";
  } else if (r.verdict === "unsafe") {
    text = `$(error) PatchProof: ${n} issues`;
    statusBar.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
  } else {
    text = `$(warning) PatchProof: ${n} issues`;
  }
  if (r.scope?.status === "out_of_scope") {
    text += " · out of scope";
  }
  statusBar.text = text;
  statusBar.tooltip = r.summary || "PatchProof";
  statusBar.command = "patchproof.showResults";
}

// ---------- 3. notification ----------

function notify(r: ScanResponse, manual: boolean): void {
  if (r.verdict === "safe") {
    if (manual) {
      void vscode.window.showInformationMessage("PatchProof: looks good");
    }
    return;
  }
  void vscode.window
    .showWarningMessage(`PatchProof: ${r.summary}`, "Copy correction prompt", "View results")
    .then((choice) => {
      if (choice === "Copy correction prompt") {
        void copyCorrectionPrompt();
      } else if (choice === "View results") {
        showResultsPanel();
      }
    });
}

// ---------- entry from onScanResult ----------

export function showScanResult(
  r: ScanResponse,
  folder: vscode.WorkspaceFolder,
  scannedFiles: string[],
  manual: boolean
): void {
  lastResult = r;
  lastFolder = folder;
  updateDiagnostics(r, folder, scannedFiles);
  updateStatusBar(r);
  notify(r, manual);
  if (panel) {
    panel.webview.html = renderHtml();
  }
}

// ---------- 5. copy prompt ----------

export async function copyCorrectionPrompt(): Promise<void> {
  if (!lastResult) {
    void vscode.window.showInformationMessage("PatchProof: No scan yet");
    return;
  }
  await vscode.env.clipboard.writeText(lastResult.correction_prompt ?? "");
  log("Correction prompt copied to clipboard.");
  void vscode.window.showInformationMessage(COPIED_MESSAGE);
}

// ---------- 4. results panel ----------

async function openFinding(index: number): Promise<void> {
  const f = lastResult?.findings?.[index];
  if (!f || !lastFolder) {
    return;
  }
  const full = resolveFile(lastFolder, f.file);
  if (!full) {
    void vscode.window.showWarningMessage(`PatchProof: file not found: ${f.file}`);
    return;
  }
  const range = lineRange(full, f.line);
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(full));
  await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.One,
    selection: new vscode.Range(range.start, range.start),
  });
}

function openReport(): void {
  const url = lastResult?.report_url ?? "";
  if (!url) {
    void vscode.window.showInformationMessage("PatchProof: this scan has no report link.");
    return;
  }
  const full = url.startsWith("/") ? `${getConfig().apiUrl}${url}` : url;
  log(`Opening report ${full}`);
  void vscode.env.openExternal(vscode.Uri.parse(full));
}

export function showResultsPanel(): void {
  if (panel) {
    panel.webview.html = renderHtml();
    panel.reveal(vscode.ViewColumn.Beside);
    return;
  }
  panel = vscode.window.createWebviewPanel("patchproofResults", "PatchProof Results", vscode.ViewColumn.Beside, {
    enableScripts: true,
    localResourceRoots: [],
  });
  panel.onDidDispose(() => {
    panel = undefined;
  });
  panel.webview.onDidReceiveMessage((msg: { type?: string; index?: number }) => {
    if (msg.type === "copy") {
      void copyCorrectionPrompt();
    } else if (msg.type === "open" && typeof msg.index === "number") {
      void openFinding(msg.index);
    } else if (msg.type === "report") {
      openReport();
    }
  });
  panel.webview.html = renderHtml();
  log("Results panel opened.");
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function verdictInfo(v: string): { label: string; color: string } {
  if (v === "safe") {
    return { label: "Safe", color: "#22C55E" };
  }
  if (v === "unsafe") {
    return { label: "Unsafe", color: "#EF4444" };
  }
  return { label: "Needs review", color: "#F59E0B" };
}

function severityColor(s: string): string {
  if (s === "critical" || s === "high") {
    return "#EF4444";
  }
  return s === "medium" ? "#F59E0B" : "#9CA3AF";
}

function renderFinding(f: Finding, index: number): string {
  const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "";
  const color = severityColor(f.severity);
  return `
    <div class="finding">
      <div class="finding-head">
        <span class="badge" style="color:${color};border-color:${color}">${esc(f.severity)}</span>
        <span class="finding-title">${esc(f.title)}</span>
      </div>
      ${loc ? `<a href="#" class="loc mono" data-action="open" data-index="${index}">${esc(loc)}</a>` : ""}
      <p class="explanation">${esc(f.explanation)}</p>
      ${f.suggested_fix ? `<div class="label">Suggested fix</div><pre class="mono box">${esc(f.suggested_fix)}</pre>` : ""}
    </div>`;
}

function renderHtml(): string {
  const nonce = crypto.randomBytes(16).toString("base64");
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';`;

  let body: string;
  const r = lastResult;
  if (!r) {
    body = `<div class="card empty">No results yet. Save a Python file or run PatchProof: Deep Scan.</div>`;
  } else {
    const v = verdictInfo(r.verdict);
    const findings = Array.isArray(r.findings) ? r.findings : [];
    const counts = r.counts ?? { critical: 0, high: 0, medium: 0, low: 0 };
    const scope = r.scope ?? { status: "unknown", summary: "", out_of_scope_files: [] };
    const scopeLabel =
      scope.status === "in_scope" ? "In scope" : scope.status === "out_of_scope" ? "Out of scope" : "Scope unknown";
    const scopeColor =
      scope.status === "in_scope" ? "#22C55E" : scope.status === "out_of_scope" ? "#EF4444" : "#9CA3AF";
    const oosFiles = Array.isArray(scope.out_of_scope_files) ? scope.out_of_scope_files : [];

    const groups = GROUPS.map((g) => {
      const items = findings
        .map((f, i) => ({ f, i }))
        .filter(({ f }) => f.category === g.category)
        .map(({ f, i }) => renderFinding(f, i))
        .join("");
      return items ? `<h2>${esc(g.title)}</h2>${items}` : "";
    }).join("");

    body = `
      <div class="banner" style="border-left-color:${v.color}">
        <div class="verdict" style="color:${v.color}">${esc(v.label)}</div>
        <div class="summary">${esc(r.summary)}</div>
      </div>

      <div class="card">
        <div class="card-title" style="color:${scopeColor}">${esc(scopeLabel)}</div>
        <p>${esc(scope.summary)}</p>
        ${
          oosFiles.length
            ? `<div class="label">Out-of-scope files</div><ul>${oosFiles
                .map((f) => `<li class="mono">${esc(f)}</li>`)
                .join("")}</ul>`
            : ""
        }
      </div>

      <div class="chips">
        <span class="chip" style="color:#EF4444">Critical ${esc(counts.critical)}</span>
        <span class="chip" style="color:#EF4444">High ${esc(counts.high)}</span>
        <span class="chip" style="color:#F59E0B">Medium ${esc(counts.medium)}</span>
        <span class="chip" style="color:#9CA3AF">Low ${esc(counts.low)}</span>
      </div>

      ${groups || `<div class="card">No findings.</div>`}

      <div class="card">
        <div class="card-title">Correction prompt</div>
        <pre class="mono box">${esc(r.correction_prompt)}</pre>
        <button data-action="copy">Copy correction prompt</button>
      </div>

      <button class="secondary" data-action="report">Open full report</button>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>PatchProof Results</title>
<style>
  body { background:#0B0D10; color:#E5E7EB; font-family: var(--vscode-font-family, system-ui, sans-serif); font-size:13px; padding:16px; line-height:1.5; }
  .mono, pre { font-family: var(--vscode-editor-font-family, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace); }
  .banner, .card, .finding { background:#14171C; border-radius:8px; padding:12px 14px; margin-bottom:12px; }
  .banner { border-left:4px solid; }
  .verdict { font-size:18px; font-weight:700; }
  .summary { margin-top:4px; }
  .card-title { font-weight:600; margin-bottom:6px; }
  .empty { color:#9CA3AF; }
  h2 { font-size:14px; margin:18px 0 8px; color:#D1D5DB; }
  .chips { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px; }
  .chip { background:#14171C; border-radius:999px; padding:3px 10px; font-weight:600; }
  .finding-head { display:flex; gap:8px; align-items:center; }
  .badge { border:1px solid; border-radius:4px; padding:0 6px; font-size:11px; text-transform:uppercase; font-weight:700; }
  .finding-title { font-weight:600; }
  .loc { display:inline-block; margin-top:4px; color:#60A5FA; text-decoration:none; }
  .loc:hover { text-decoration:underline; }
  .explanation { margin:6px 0; }
  .label { font-size:11px; color:#9CA3AF; text-transform:uppercase; margin-top:6px; }
  .box { background:#0B0D10; border:1px solid #262B33; border-radius:6px; padding:8px 10px; white-space:pre-wrap; word-break:break-word; margin:4px 0 8px; }
  ul { margin:4px 0; padding-left:18px; }
  button { background:#22C55E; color:#0B0D10; border:none; border-radius:6px; padding:6px 12px; font-weight:600; cursor:pointer; }
  button:hover { filter:brightness(1.1); }
  button.secondary { background:transparent; color:#E5E7EB; border:1px solid #374151; }
</style>
</head>
<body>
${body}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.addEventListener("click", (e) => {
    const el = e.target instanceof Element ? e.target.closest("[data-action]") : null;
    if (!el) { return; }
    e.preventDefault();
    const action = el.getAttribute("data-action");
    if (action === "open") {
      vscode.postMessage({ type: "open", index: Number(el.getAttribute("data-index")) });
    } else {
      vscode.postMessage({ type: action });
    }
  });
</script>
</body>
</html>`;
}
