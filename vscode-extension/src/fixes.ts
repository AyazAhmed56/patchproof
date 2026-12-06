import * as path from "path";
import * as vscode from "vscode";
import { log } from "./log";
import {
  addDismissal,
  getEntry,
  getLiveFindings,
  hasFix,
  isVisible,
  markApplied,
  onDidChange,
  resolvePath,
  type FindingRef,
  type ScanEntry,
} from "./state";

const SCHEME = "patchproof-fix";
const CATEGORY_LABEL: Record<string, string> = {
  scope: "Scope",
  hallucination: "Hallucination",
  regression: "Regression",
  security: "Security",
  dependency: "Dependency",
};

const virtualDocs = new Map<string, string>();
let docCounter = 0;

/** Diagnostic message for a finding; also used to match diagnostics back to findings. */
export function diagnosticMessage(ref: FindingRef): string {
  const f = ref.entry.result.findings[ref.index];
  return `[${CATEGORY_LABEL[f.category] ?? String(f.category)}] ${f.title}: ${f.explanation}`;
}

class FixContentProvider implements vscode.TextDocumentContentProvider {
  provideTextDocumentContent(uri: vscode.Uri): string {
    return virtualDocs.get(uri.toString()) ?? "";
  }
}

/** "$(lightbulb) PatchProof: fix available - Preview" above each fix's start line. */
class FixCodeLensProvider implements vscode.CodeLensProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  refresh(): void {
    this.emitter.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const docPath = path.normalize(document.uri.fsPath);
    const lenses: vscode.CodeLens[] = [];
    for (const ref of allFixRefs()) {
      const fix = ref.entry.result.findings[ref.index].fix!;
      if (resolvePath(ref.entry.folderPath, fix.file) !== docPath) {
        continue;
      }
      const line = Math.min(fix.start_line - 1, Math.max(0, document.lineCount - 1));
      lenses.push(
        new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
          title: "$(lightbulb) PatchProof: fix available - Preview",
          command: "patchproof.previewFix",
          arguments: [ref.entry.id, ref.index],
        })
      );
    }
    return lenses;
  }
}

/** Quick Fixes on PatchProof diagnostics: "Preview fix" and "Dismiss this finding". */
class FindingCodeActionProvider implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];

  provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    const refs = getLiveFindings().get(path.normalize(document.uri.fsPath)) ?? [];
    const actions: vscode.CodeAction[] = [];
    for (const diag of context.diagnostics) {
      if (diag.source !== "PatchProof") {
        continue;
      }
      const ref = refs.find((r) => isVisible(r.entry, r.index) && diagnosticMessage(r) === diag.message);
      if (!ref) {
        continue;
      }
      if (hasFix(ref.entry, ref.index)) {
        const a = new vscode.CodeAction("PatchProof: Preview fix", vscode.CodeActionKind.QuickFix);
        a.diagnostics = [diag];
        a.command = { title: "Preview fix", command: "patchproof.previewFix", arguments: [ref.entry.id, ref.index] };
        actions.push(a);
      }
      const d = new vscode.CodeAction("PatchProof: Dismiss this finding", vscode.CodeActionKind.QuickFix);
      d.diagnostics = [diag];
      d.command = { title: "Dismiss", command: "patchproof.dismissFinding", arguments: [ref.entry.id, ref.index] };
      actions.push(d);
    }
    return actions;
  }
}

/** Every visible finding with an applicable fix, across all live results. */
function allFixRefs(): FindingRef[] {
  const seen = new Set<string>();
  const out: FindingRef[] = [];
  for (const list of getLiveFindings().values()) {
    for (const r of list) {
      const key = `${r.entry.id}#${r.index}`;
      if (!seen.has(key) && isVisible(r.entry, r.index) && hasFix(r.entry, r.index)) {
        seen.add(key);
        out.push(r);
      }
    }
  }
  return out;
}

async function closeDiff(virtualUri: vscode.Uri): Promise<void> {
  const target = virtualUri.toString();
  const tabs = vscode.window.tabGroups.all
    .flatMap((g) => g.tabs)
    .filter((t) => t.input instanceof vscode.TabInputTextDiff && t.input.modified.toString() === target);
  if (tabs.length) {
    await vscode.window.tabGroups.close(tabs);
  }
  virtualDocs.delete(target);
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

export type FixOutcome = "accepted" | "rejected" | "cancelled" | "stale" | "unavailable";

/**
 * Opens a diff of the fix, asks Accept/Reject (modal), and applies it only on Accept
 * if the target lines still match the scan snapshot. Never saves the file.
 */
export async function previewAndApply(entry: ScanEntry, index: number): Promise<FixOutcome> {
  if (!hasFix(entry, index)) {
    void vscode.window.showInformationMessage("PatchProof: no fix available for this finding.");
    return "unavailable";
  }
  const finding = entry.result.findings[index];
  const fix = finding.fix!;
  const abs = resolvePath(entry.folderPath, fix.file);
  let doc: vscode.TextDocument;
  try {
    doc = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  } catch {
    void vscode.window.showWarningMessage(`PatchProof: file not found: ${fix.file}`);
    return "unavailable";
  }
  const eol = doc.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const start = fix.start_line;
  const end = fix.end_line;
  const replacementLines = splitLines(fix.replacement.replace(/\r?\n$/, ""));
  const current = splitLines(doc.getText());
  const proposed = [...current.slice(0, start - 1), ...replacementLines, ...current.slice(end)];

  const virtualUri = vscode.Uri.from({ scheme: SCHEME, path: `/${++docCounter}/${path.basename(abs)}` });
  virtualDocs.set(virtualUri.toString(), proposed.join(eol));
  log(`Previewing fix for "${finding.title}" (${fix.file} lines ${start}-${end}).`);
  await vscode.commands.executeCommand("vscode.diff", doc.uri, virtualUri, `PatchProof fix: ${finding.title} (review)`, {
    preview: true,
  });

  const choice = await vscode.window.showInformationMessage(
    `Apply this fix to ${fix.file} lines ${start}-${end}?`,
    { modal: true },
    "Accept",
    "Reject"
  );
  if (choice !== "Accept") {
    await closeDiff(virtualUri);
    log(`Fix ${choice === "Reject" ? "rejected" : "cancelled"}: ${finding.title}`);
    return choice === "Reject" ? "rejected" : "cancelled";
  }

  // Safety check: the target lines must still match what was scanned.
  const fresh = await vscode.workspace.openTextDocument(vscode.Uri.file(abs));
  const now = splitLines(fresh.getText());
  const snap = splitLines(entry.snapshots.get(abs) ?? "");
  let matches = end <= snap.length && end <= now.length;
  for (let i = start - 1; matches && i < end; i++) {
    matches = now[i] === snap[i];
  }
  if (!matches) {
    await closeDiff(virtualUri);
    log(`Fix not applied (file changed since scan): ${finding.title}`);
    void vscode.window.showWarningMessage("The file changed since the scan. Run a scan again.");
    return "stale";
  }

  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    fresh.uri,
    new vscode.Range(start - 1, 0, end - 1, fresh.lineAt(end - 1).text.length),
    replacementLines.join(eol)
  );
  const ok = await vscode.workspace.applyEdit(edit);
  await closeDiff(virtualUri);
  if (!ok) {
    void vscode.window.showErrorMessage("PatchProof: could not apply the fix.");
    return "unavailable";
  }
  markApplied(entry, index);
  log(`Fix applied (not saved): ${finding.title}`);
  void vscode.window.showInformationMessage("Fix applied. Save to re-scan.");
  return "accepted";
}

/** "Review all fixes one by one": bottom-up per file so earlier lines don't shift. Esc stops. */
export async function reviewAllFixes(): Promise<void> {
  const refs = allFixRefs().sort((a, b) => {
    const fa = a.entry.result.findings[a.index].fix!;
    const fb = b.entry.result.findings[b.index].fix!;
    const pa = resolvePath(a.entry.folderPath, fa.file);
    const pb = resolvePath(b.entry.folderPath, fb.file);
    return pa === pb ? fb.start_line - fa.start_line : pa.localeCompare(pb);
  });
  if (refs.length === 0) {
    void vscode.window.showInformationMessage("PatchProof: no fixes to review.");
    return;
  }
  log(`Reviewing ${refs.length} fix(es) one by one.`);
  for (const r of refs) {
    if (!hasFix(r.entry, r.index) || !isVisible(r.entry, r.index)) {
      continue;
    }
    const outcome = await previewAndApply(r.entry, r.index);
    if (outcome === "cancelled") {
      log("Fix review stopped.");
      break;
    }
  }
}

/** Asks an optional reason and remembers the dismissal by fingerprint. */
export async function dismissFinding(entry: ScanEntry, index: number): Promise<void> {
  const f = entry.result.findings[index];
  const fingerprint = entry.fingerprints[index];
  if (!f || !fingerprint) {
    return;
  }
  const pick = await vscode.window.showQuickPick(
    ["False alarm", "Intended", "Won't fix", "Other reason...", "No reason"],
    { title: `Dismiss: ${f.title}`, placeHolder: "Why are you dismissing this finding? (optional)" }
  );
  if (pick === undefined) {
    return;
  }
  let reason = pick === "No reason" ? "" : pick.toLowerCase();
  if (pick === "Other reason...") {
    const typed = await vscode.window.showInputBox({ title: "PatchProof", prompt: "Reason (optional)" });
    if (typed === undefined) {
      return;
    }
    reason = typed.trim();
  }
  await addDismissal({
    fingerprint,
    reason,
    title: f.title,
    file: f.file,
    category: f.category,
    time: new Date().toISOString(),
  });
  log(`Dismissed finding "${f.title}"${reason ? ` (${reason})` : ""}.`);
  void vscode.window.showInformationMessage("PatchProof: finding dismissed.");
}

export function initFixes(context: vscode.ExtensionContext): void {
  const lenses = new FixCodeLensProvider();
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, new FixContentProvider()),
    vscode.languages.registerCodeLensProvider({ scheme: "file" }, lenses),
    vscode.languages.registerCodeActionsProvider({ scheme: "file" }, new FindingCodeActionProvider(), {
      providedCodeActionKinds: FindingCodeActionProvider.kinds,
    }),
    onDidChange(() => lenses.refresh()),
    vscode.commands.registerCommand("patchproof.previewFix", async (entryId: string, index: number) => {
      const entry = getEntry(entryId);
      if (entry) {
        await previewAndApply(entry, index);
      }
    }),
    vscode.commands.registerCommand("patchproof.dismissFinding", async (entryId: string, index: number) => {
      const entry = getEntry(entryId);
      if (entry) {
        await dismissFinding(entry, index);
      }
    })
  );
}
