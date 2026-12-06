import * as vscode from "vscode";
import { getConfig } from "./config";
import { initLog, log } from "./log";
import { NOT_PROVIDED, promptForRequest } from "./request";
import { deepScan, enqueueScan, quickScan, scheduleQuickScanOnSave } from "./scan";
import { copyCorrectionPrompt, initUi, showResultsPanel } from "./ui";

export { getUserRequest, USER_REQUEST_KEY } from "./request";

export function activate(context: vscode.ExtensionContext): void {
  initLog(context);
  log("Activating PatchProof...");

  const cfg = getConfig();
  log(
    `Settings: apiUrl=${cfg.apiUrl}, projectName=${cfg.projectName}, scanOnSave=${cfg.scanOnSave}, ` +
      `runSemgrep=${cfg.runSemgrep}, runRuff=${cfg.runRuff}, pytestCommand="${cfg.pytestCommand}"`
  );

  initUi(context);

  context.subscriptions.push(
    vscode.commands.registerCommand("patchproof.setRequest", async () => {
      log('Command "Set what I asked the AI" invoked.');
      const request = await promptForRequest(context);
      if (request === undefined) {
        return;
      }
      const shown = request || NOT_PROVIDED;
      void vscode.window.showInformationMessage(`PatchProof will check changes against: ${shown}`);
    }),

    vscode.commands.registerCommand("patchproof.scanFile", () => {
      log('Command "Scan current file" invoked.');
      const doc = vscode.window.activeTextEditor?.document;
      if (!doc) {
        void vscode.window.showInformationMessage("PatchProof: open a Python file to scan.");
        return;
      }
      if (doc.languageId !== "python") {
        void vscode.window.showInformationMessage("PatchProof: the quick scan only works on Python files.");
        return;
      }
      enqueueScan(() => quickScan(context, doc, true), `quick scan of ${doc.fileName}`);
    }),

    vscode.commands.registerCommand("patchproof.deepScan", () => {
      log('Command "Deep Scan (all changes + tests)" invoked.');
      enqueueScan(() => deepScan(context), "deep scan");
    }),

    vscode.commands.registerCommand("patchproof.showResults", () => {
      log('Command "Show last results" invoked.');
      showResultsPanel();
    }),
    vscode.commands.registerCommand("patchproof.copyPrompt", async () => {
      log('Command "Copy correction prompt" invoked.');
      await copyCorrectionPrompt();
    }),

    vscode.commands.registerCommand("patchproof.openDashboard", async () => {
      const { apiUrl } = getConfig();
      const url = `${apiUrl}/dashboard`;
      log(`Command "Open dashboard" invoked; opening ${url}`);
      const opened = await vscode.env.openExternal(vscode.Uri.parse(url));
      if (!opened) {
        log(`Failed to open ${url}`);
        void vscode.window.showWarningMessage(`PatchProof: could not open ${url}`);
      }
    }),

    vscode.workspace.onDidSaveTextDocument((doc) => scheduleQuickScanOnSave(context, doc)),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("patchproof")) {
        const c = getConfig();
        log(`Settings changed: apiUrl=${c.apiUrl}, projectName=${c.projectName}`);
      }
    })
  );
  log("Commands registered.");
  log("PatchProof activated.");
}

export function deactivate(): void {
  log("PatchProof deactivated.");
}
