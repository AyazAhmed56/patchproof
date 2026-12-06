import * as vscode from "vscode";
import { getConfig } from "./config";
import { initLog, log } from "./log";
import { NOT_PROVIDED, promptForRequest } from "./request";
import { deepScan, enqueueScan, quickScan, scheduleQuickScanOnSave } from "./scan";

export { getUserRequest, USER_REQUEST_KEY } from "./request";

function comingSoon(commandName: string): void {
  log(`Command "${commandName}" invoked (coming soon).`);
  void vscode.window.showInformationMessage(`PatchProof: ${commandName}: Coming soon.`);
}

export function activate(context: vscode.ExtensionContext): void {
  initLog(context);
  log("Activating PatchProof...");

  const cfg = getConfig();
  log(
    `Settings: apiUrl=${cfg.apiUrl}, projectName=${cfg.projectName}, scanOnSave=${cfg.scanOnSave}, ` +
      `runSemgrep=${cfg.runSemgrep}, runRuff=${cfg.runRuff}, pytestCommand="${cfg.pytestCommand}"`
  );

  // Status bar item (left)
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.text = "$(shield) PatchProof";
  statusBar.tooltip = "PatchProof: Show last results";
  statusBar.command = "patchproof.showResults";
  statusBar.show();
  context.subscriptions.push(statusBar);
  log("Status bar item created.");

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
      enqueueScan(() => quickScan(context, doc), `quick scan of ${doc.fileName}`);
    }),

    vscode.commands.registerCommand("patchproof.deepScan", () => {
      log('Command "Deep Scan (all changes + tests)" invoked.');
      enqueueScan(() => deepScan(context), "deep scan");
    }),

    vscode.commands.registerCommand("patchproof.showResults", () => comingSoon("Show last results")),
    vscode.commands.registerCommand("patchproof.copyPrompt", () =>
      comingSoon("Copy correction prompt")
    ),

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
