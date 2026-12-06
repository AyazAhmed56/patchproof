import * as vscode from "vscode";

let output: vscode.OutputChannel | undefined;

/** Creates the "PatchProof" output channel. Call once from activate(). */
export function initLog(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel("PatchProof");
  context.subscriptions.push(output);
}

/** Writes a timestamped line to the "PatchProof" output channel. */
export function log(message: string): void {
  const time = new Date().toISOString();
  output?.appendLine(`[${time}] ${message}`);
}

/** Writes raw text (no timestamp), e.g. a multi-line report. */
export function logRaw(text: string): void {
  output?.appendLine(text);
}

export function showLog(): void {
  output?.show(true);
}
