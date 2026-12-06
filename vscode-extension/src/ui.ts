import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { hasKey } from "./auth";
import { getConfig } from "./config";
import { diagnosticMessage, dismissFinding, previewAndApply } from "./fixes";
import { log } from "./log";
import { USER_REQUEST_KEY } from "./request";
import {
  entryFromStored,
  getDismissals,
  getHistory,
  getLatest,
  getLiveFindings,
  hasFix,
  isDismissed,
  isVisible,
  onDidChange,
  removeDismissal,
  resolveFile,
  setLatest,
  visibleIndexes,
  type ScanEntry,
  type StoredScan,
} from "./state";
import type { Category, Finding, Severity } from "./types";

const GROUPS: Array<{ category: Category; title: string }> = [
  { category: "scope", title: "Out of scope" },
  { category: "hallucination", title: "Hallucinations" },
  { category: "regression", title: "Regressions" },
  { category: "security", title: "Security" },
  { category: "dependency", title: "Dependencies" },
];

const COPIED_MESSAGE = "Correction prompt copied. Paste it into your AI assistant.";

let ctx: vscode.ExtensionContext | undefined;
let diagnostics: vscode.DiagnosticCollection | undefined;
let statusBar: vscode.StatusBarItem | undefined;
let panel: vscode.WebviewPanel | undefined;
/** Entry shown in the panel's Latest tab when a past scan is opened; undefined = latest. */
let viewedPast: ScanEntry | undefined;
let panelTab: "latest" | "history" = "latest";
/** Show "PatchProof: On/Off" until a scan result replaces it. */
let showOnOff = true;

/** Creates the diagnostic collection and the status bar item. Call once from activate(). */
export function initUi(context: vscode.ExtensionContext): void {
  ctx = context;
  diagnostics = vscode.languages.createDiagnosticCollection("patchproof");
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "patchproof.menu";
  context.subscriptions.push(diagnostics, statusBar, onDidChange(() => refreshAll()));
  updateStatusBar();
  statusBar.show();
  log("Status bar item and diagnostics created.");
}

function refreshAll(): void {
  rebuildDiagnostics();
  updateStatusBar();
  refreshPanel();
}

// ---------- diagnostics ----------

function lineRange(document: string | undefined, line: number | null): vscode.Range {
  const lines = (document ?? "").split(/\r?\n/);
  const idx = Math.min(Math.max(0, (line ?? 1) - 1), Math.max(0, lines.length - 1));
  return new vscode.Range(idx, 0, idx, (lines[idx] ?? "").length);
}

function toSeverity(s: Severity): vscode.DiagnosticSeverity {
  if (s === "critical" || s === "high") {
    return vscode.DiagnosticSeverity.Error;
  }
  return s === "medium" ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
}

function readText(abs: string): string | undefined {
  const open = vscode.workspace.textDocuments.find((d) => path.normalize(d.uri.fsPath) === abs);
  if (open) {
    return open.getText();
  }
  try {
    return fs.readFileSync(abs, "utf8");
  } catch {
    return undefined;
  }
}

function rebuildDiagnostics(): void {
  if (!diagnostics) {
    return;
  }
  diagnostics.clear();
  for (const [abs, refs] of getLiveFindings()) {
    const text = readText(abs);
    const list: vscode.Diagnostic[] = [];
    for (const ref of refs) {
      if (!isVisible(ref.entry, ref.index)) {
        continue;
      }
      const f = ref.entry.result.findings[ref.index];
      const d = new vscode.Diagnostic(lineRange(text, f.line), diagnosticMessage(ref), toSeverity(f.severity));
      d.source = "PatchProof";
      list.push(d);
    }
    if (list.length) {
      diagnostics.set(vscode.Uri.file(abs), list);
    }
  }
}

// ---------- status bar ----------

function currentRequest(): string {
  return (ctx?.workspaceState.get<string>(USER_REQUEST_KEY, "") ?? "").trim() || "(not set)";
}

/** Shows On/Off until the next scan result. */
export function showOnOffStatus(): void {
  showOnOff = true;
  updateStatusBar();
}

export function updateStatusBar(): void {
  if (!statusBar) {
    return;
  }
  const checking = `Checking against: ${currentRequest()}`;
  const latest = getLatest();
  statusBar.backgroundColor = undefined;
  if (showOnOff || !latest) {
    statusBar.text = getConfig().enabled ? "$(shield) PatchProof: On" : "$(circle-slash) PatchProof: Off";
    statusBar.tooltip = checking;
    return;
  }
  const r = latest.result;
  const n = visibleIndexes(latest).length;
  let text: string;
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
  statusBar.tooltip = r.summary ? `${r.summary}\n${checking}` : checking;
}

// ---------- notification ----------

function notify(entry: ScanEntry, manual: boolean): void {
  const r = entry.result;
  if (r.verdict === "safe") {
    if (manual) {
      void vscode.window.showInformationMessage("PatchProof: looks good");
    }
    return;
  }
  void vscode.window
    .showWarningMessage(`PatchProof: ${r.summary}`, "Copy correction prompt", "Send to AI chat", "View results")
    .then((choice) => {
      if (choice === "Copy correction prompt") {
        void copyCorrectionPrompt(entry);
      } else if (choice === "Send to AI chat") {
        void sendToAiChat(entry);
      } else if (choice === "View results") {
        showResultsPanel();
      }
    });
}

/** Entry point from onScanResult. */
export async function showScanResult(entry: ScanEntry, manual: boolean): Promise<void> {
  showOnOff = false;
  viewedPast = undefined;
  await setLatest(entry); // fires refreshAll
  notify(entry, manual);
}

// ---------- copy / send prompt ----------

export async function copyCorrectionPrompt(entry: ScanEntry | undefined = getLatest()): Promise<void> {
  if (!entry) {
    void vscode.window.showInformationMessage("PatchProof: No scan yet");
    return;
  }
  await vscode.env.clipboard.writeText(entry.result.correction_prompt ?? "");
  log("Correction prompt copied to clipboard.");
  void vscode.window.showInformationMessage(COPIED_MESSAGE);
}

/** Copies the prompt, then tries to open the AI chat with it. */
export async function sendToAiChat(entry: ScanEntry | undefined = getLatest()): Promise<void> {
  if (!entry) {
    void vscode.window.showInformationMessage("PatchProof: No scan yet");
    return;
  }
  const prompt = entry.result.correction_prompt ?? "";
  await vscode.env.clipboard.writeText(prompt);
  try {
    await vscode.commands.executeCommand("workbench.action.chat.open", { query: prompt });
    log("Correction prompt sent to AI chat.");
  } catch (err) {
    log(`Could not open AI chat: ${err instanceof Error ? err.message : String(err)}`);
    void vscode.window.showInformationMessage("Copied. Paste it into your AI chat.");
  }
}

// ---------- quick menu (status bar click) ----------

export async function showMenu(): Promise<void> {
  const enabled = getConfig().enabled;
  const connected = await hasKey();
  const items: Array<vscode.QuickPickItem & { command: string }> = [
    { label: enabled ? "$(circle-slash) Turn off" : "$(shield) Turn on", command: "patchproof.toggle" },
    { label: "$(edit) Set what I asked the AI", description: currentRequest(), command: "patchproof.setRequest" },
    { label: "$(file-code) Scan current file", command: "patchproof.scanFile" },
    { label: "$(search) Deep Scan", command: "patchproof.deepScan" },
    { label: "$(list-unordered) Show last results", command: "patchproof.showResults" },
    { label: "$(history) Scan history", command: "patchproof.history" },
    { label: "$(lightbulb) Review all fixes", command: "patchproof.applyAllFixes" },
    connected
      ? { label: "$(debug-disconnect) Disconnect account", command: "patchproof.disconnect" }
      : { label: "$(plug) Connect account", command: "patchproof.connect" },
    { label: "$(link-external) Open dashboard", command: "patchproof.openDashboard" },
  ];
  const pick = await vscode.window.showQuickPick(items, { title: "PatchProof" });
  if (pick) {
    await vscode.commands.executeCommand(pick.command);
  }
}

// ---------- history ----------

const VERDICT_ICON: Record<string, string> = { safe: "✅", needs_review: "⚠️", unsafe: "⛔" };

function verdictLabel(v: string): string {
  return v === "safe" ? "Safe" : v === "unsafe" ? "Unsafe" : "Needs review";
}

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) {
    return "just now";
  }
  const m = Math.round(s / 60);
  if (m < 60) {
    return `${m} min ago`;
  }
  const h = Math.round(m / 60);
  if (h < 24) {
    return `${h} h ago`;
  }
  return `${Math.round(h / 24)} d ago`;
}

function storedIssueCount(s: StoredScan): number {
  const findings = Array.isArray(s.result?.findings) ? s.result.findings : [];
  return findings.filter((_, i) => !isDismissed(s.fingerprints?.[i])).length;
}

function historyLabel(s: StoredScan): string {
  const req = s.user_request.length > 40 ? `${s.user_request.slice(0, 40)}…` : s.user_request;
  const parts = [
    `${VERDICT_ICON[s.verdict] ?? "•"} ${verdictLabel(s.verdict)}`,
    `${storedIssueCount(s)} issues`,
    `'${req}'`,
  ];
  if (s.commit) {
    parts.push(s.commit);
  }
  parts.push(timeAgo(s.time));
  return parts.join(" · ");
}

export async function showHistoryPick(): Promise<void> {
  const history = getHistory();
  if (history.length === 0) {
    void vscode.window.showInformationMessage("PatchProof: no scans in history yet.");
    return;
  }
  const pick = await vscode.window.showQuickPick(
    history.map((s, i) => ({ label: historyLabel(s), description: s.branch, detail: s.files.join(", "), i })),
    { title: "PatchProof: Scan history", matchOnDetail: true }
  );
  if (pick) {
    showPast(history[pick.i]);
  }
}

function showPast(s: StoredScan): void {
  viewedPast = entryFromStored(s);
  panelTab = "latest";
  showResultsPanel();
}

// ---------- results panel ----------

function viewedEntry(): ScanEntry | undefined {
  return viewedPast ?? getLatest();
}

async function openFinding(entry: ScanEntry, index: number): Promise<void> {
  const f = entry.result.findings[index];
  if (!f) {
    return;
  }
  const full = resolveFile(entry.folderPath, f.file);
  if (!full) {
    void vscode.window.showWarningMessage(`PatchProof: file not found: ${f.file}`);
    return;
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(full));
  const pos = lineRange(doc.getText(), f.line).start;
  await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.One,
    selection: new vscode.Range(pos, pos),
  });
}

function openReport(entry: ScanEntry | undefined): void {
  const url = entry?.result.report_url ?? "";
  if (!url) {
    void vscode.window.showInformationMessage("PatchProof: this scan has no report link.");
    return;
  }
  const full = url.startsWith("/") ? `${getConfig().apiUrl}${url}` : url;
  log(`Opening report ${full}`);
  void vscode.env.openExternal(vscode.Uri.parse(full));
}

function refreshPanel(): void {
  if (panel) {
    panel.webview.html = renderHtml();
  }
}

interface PanelMessage {
  type?: string;
  index?: number;
  fingerprint?: string;
  tab?: string;
}

export function showResultsPanel(): void {
  if (panel) {
    refreshPanel();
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
  panel.webview.onDidReceiveMessage(async (msg: PanelMessage) => {
    const entry = viewedEntry();
    const idx = typeof msg.index === "number" ? msg.index : -1;
    switch (msg.type) {
      case "copy":
        await copyCorrectionPrompt(entry);
        break;
      case "chat":
        await sendToAiChat(entry);
        break;
      case "open":
        if (entry && idx >= 0) {
          await openFinding(entry, idx);
        }
        break;
      case "report":
        openReport(entry);
        break;
      case "fix":
        if (entry && idx >= 0) {
          await previewAndApply(entry, idx);
        }
        break;
      case "dismiss":
        if (entry && idx >= 0) {
          await dismissFinding(entry, idx);
        }
        break;
      case "restore":
        if (msg.fingerprint) {
          await removeDismissal(msg.fingerprint);
        }
        break;
      case "history": {
        const s = getHistory()[idx];
        if (s) {
          showPast(s);
        }
        break;
      }
      case "latest":
        viewedPast = undefined;
        panelTab = "latest";
        refreshPanel();
        break;
      case "tab":
        panelTab = msg.tab === "history" ? "history" : "latest";
        break;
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

function verdictColor(v: string): string {
  return v === "safe" ? "#22C55E" : v === "unsafe" ? "#EF4444" : "#F59E0B";
}

function severityColor(s: string): string {
  if (s === "critical" || s === "high") {
    return "#EF4444";
  }
  return s === "medium" ? "#F59E0B" : "#9CA3AF";
}

function renderFinding(entry: ScanEntry, f: Finding, index: number): string {
  const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "";
  const color = severityColor(f.severity);
  let fixButton = "";
  if (f.fix) {
    fixButton = hasFix(entry, index)
      ? `<button data-action="fix" data-index="${index}">Preview &amp; apply</button>`
      : `<button disabled title="${entry.past ? "Fixes are disabled for past scans" : "Fix not available"}">Preview &amp; apply</button>`;
  }
  return `
    <div class="finding">
      <div class="finding-head">
        <span class="badge" style="color:${color};border-color:${color}">${esc(f.severity)}</span>
        <span class="finding-title">${esc(f.title)}</span>
      </div>
      ${loc ? `<a href="#" class="loc mono" data-action="open" data-index="${index}">${esc(loc)}</a>` : ""}
      <p class="explanation">${esc(f.explanation)}</p>
      ${f.suggested_fix ? `<div class="label">Suggested fix</div><pre class="mono box">${esc(f.suggested_fix)}</pre>` : ""}
      <div class="actions">
        ${fixButton}
        <button class="secondary" data-action="dismiss" data-index="${index}">Dismiss</button>
      </div>
    </div>`;
}

function renderDismissed(): string {
  const list = getDismissals();
  if (list.length === 0) {
    return "";
  }
  const rows = list
    .map(
      (d) => `
      <div class="dismissed-row">
        <div>
          <div class="finding-title">${esc(d.title)}</div>
          <div class="muted mono">${esc(d.file)} · ${esc(d.category)}${d.reason ? ` · ${esc(d.reason)}` : ""}</div>
        </div>
        <button class="secondary" data-action="restore" data-fingerprint="${esc(d.fingerprint)}">Restore</button>
      </div>`
    )
    .join("");
  return `<details class="card"><summary>Dismissed (${list.length})</summary>${rows}</details>`;
}

function renderLatest(entry: ScanEntry | undefined): string {
  if (!entry) {
    return `<div class="card empty">No results yet. Save a Python file or run PatchProof: Deep Scan.</div>${renderDismissed()}`;
  }
  const r = entry.result;
  const color = verdictColor(r.verdict);
  const findings = r.findings;
  const visible = new Set(visibleIndexes(entry));
  const sc = r.counts;
  const counts = { critical: sc?.critical ?? 0, high: sc?.high ?? 0, medium: sc?.medium ?? 0, low: sc?.low ?? 0 };
  findings.forEach((f, i) => {
    if (!visible.has(i) && f.severity in counts) {
      counts[f.severity] = Math.max(0, counts[f.severity] - 1);
    }
  });
  const scope = r.scope ?? { status: "unknown", summary: "", out_of_scope_files: [] };
  const scopeLabel =
    scope.status === "in_scope" ? "In scope" : scope.status === "out_of_scope" ? "Out of scope" : "Scope unknown";
  const scopeColor = scope.status === "in_scope" ? "#22C55E" : scope.status === "out_of_scope" ? "#EF4444" : "#9CA3AF";
  const oosFiles = Array.isArray(scope.out_of_scope_files) ? scope.out_of_scope_files : [];

  const groups = GROUPS.map((g) => {
    const items = findings
      .map((f, i) => ({ f, i }))
      .filter(({ f, i }) => f.category === g.category && visible.has(i))
      .map(({ f, i }) => renderFinding(entry, f, i))
      .join("");
    return items ? `<h2>${esc(g.title)}</h2>${items}` : "";
  }).join("");

  const pastBanner = entry.past
    ? `<div class="past">Past scan from ${esc(new Date(entry.time).toLocaleString())}
         <button class="secondary small" data-action="latest">Back to latest</button></div>`
    : "";

  return `
    ${pastBanner}
    <div class="banner" style="border-left-color:${color}">
      <div class="verdict" style="color:${color}">${esc(verdictLabel(r.verdict))}</div>
      <div class="summary">${esc(r.summary)}</div>
    </div>

    <div class="card">
      <div class="card-title" style="color:${scopeColor}">${esc(scopeLabel)}</div>
      <p>${esc(scope.summary)}</p>
      ${
        oosFiles.length
          ? `<div class="label">Out-of-scope files</div><ul>${oosFiles.map((f) => `<li class="mono">${esc(f)}</li>`).join("")}</ul>`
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

    ${renderDismissed()}

    <div class="card">
      <div class="card-title">Correction prompt</div>
      <pre class="mono box">${esc(r.correction_prompt)}</pre>
      <div class="actions">
        <button data-action="copy">Copy correction prompt</button>
        <button data-action="chat">Send to AI chat</button>
      </div>
    </div>

    <button class="secondary" data-action="report">Open full report</button>`;
}

function renderHistory(): string {
  const history = getHistory();
  if (history.length === 0) {
    return `<div class="card empty">No scans in history yet.</div>`;
  }
  return history
    .map(
      (s, i) => `
      <div class="card history-row">
        <div>
          <div class="finding-title" style="color:${verdictColor(s.verdict)}">${esc(historyLabel(s))}</div>
          <div class="muted mono">${esc(s.branch)}${s.files.length ? ` · ${esc(s.files.join(", "))}` : ""}</div>
        </div>
        <button class="secondary" data-action="history" data-index="${i}">Open</button>
      </div>`
    )
    .join("");
}

function renderHtml(): string {
  const nonce = crypto.randomBytes(16).toString("base64");
  const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';`;
  const latestActive = panelTab === "latest";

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
  .empty, .muted { color:#9CA3AF; }
  .muted { font-size:12px; }
  h2 { font-size:14px; margin:18px 0 8px; color:#D1D5DB; }
  .tabs { display:flex; gap:4px; margin-bottom:14px; border-bottom:1px solid #262B33; }
  .tab { background:transparent; color:#9CA3AF; border:none; border-bottom:2px solid transparent; border-radius:0; padding:6px 12px; }
  .tab.active { color:#E5E7EB; border-bottom-color:#22C55E; }
  .hidden { display:none; }
  .past { background:#1F2937; border-radius:8px; padding:8px 12px; margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; gap:8px; }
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
  .actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:6px; }
  .dismissed-row, .history-row { display:flex; justify-content:space-between; align-items:center; gap:12px; }
  .dismissed-row { padding:8px 0; border-top:1px solid #262B33; }
  summary { cursor:pointer; font-weight:600; }
  ul { margin:4px 0; padding-left:18px; }
  button { background:#22C55E; color:#0B0D10; border:none; border-radius:6px; padding:6px 12px; font-weight:600; cursor:pointer; }
  button:hover { filter:brightness(1.1); }
  button:disabled { opacity:0.4; cursor:not-allowed; filter:none; }
  button.secondary { background:transparent; color:#E5E7EB; border:1px solid #374151; }
  button.small { padding:2px 8px; font-size:12px; }
</style>
</head>
<body>
<div class="tabs">
  <button class="tab ${latestActive ? "active" : ""}" data-tab="latest">Latest</button>
  <button class="tab ${latestActive ? "" : "active"}" data-tab="history">History</button>
</div>
<div id="tab-latest" class="${latestActive ? "" : "hidden"}">${renderLatest(viewedEntry())}</div>
<div id="tab-history" class="${latestActive ? "hidden" : ""}">${renderHistory()}</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const tab = target ? target.closest("[data-tab]") : null;
    if (tab) {
      const name = tab.getAttribute("data-tab");
      document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
      document.getElementById("tab-latest").classList.toggle("hidden", name !== "latest");
      document.getElementById("tab-history").classList.toggle("hidden", name !== "history");
      vscode.postMessage({ type: "tab", tab: name });
      return;
    }
    const el = target ? target.closest("[data-action]") : null;
    if (!el || el.disabled) { return; }
    e.preventDefault();
    const msg = { type: el.getAttribute("data-action") };
    if (el.hasAttribute("data-index")) { msg.index = Number(el.getAttribute("data-index")); }
    if (el.hasAttribute("data-fingerprint")) { msg.fingerprint = el.getAttribute("data-fingerprint"); }
    vscode.postMessage(msg);
  });
</script>
</body>
</html>`;
}
