import * as vscode from "vscode";
import { connectAccount, disconnectAccount, initAuth } from "./auth";
import { getConfig } from "./config";
import { initFixes, reviewAllFixes } from "./fixes";
import { initLog, log } from "./log";
import { NOT_PROVIDED, promptForRequest } from "./request";
import { deepScan, enqueueScan, quickScan, scheduleQuickScanOnSave } from "./scan";
import { clearDismissals, clearHistory, initState } from "./state";
import {
  copyCorrectionPrompt,
  initUi,
  showHistoryPick,
  showMenu,
  showOnOffStatus,
  showResultsPanel,
  updateStatusBar,
} from "./ui";

export { getUserRequest, USER_REQUEST_KEY } from "./request";

const WELCOMED_KEY = "patchproof.welcomed";

async function toggleEnabled(): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("patchproof");
  const next = !getConfig().enabled;
  const inspect = cfg.inspect<boolean>("enabled");
  const target =
    inspect?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  await cfg.update("enabled", next, target);
  log(`PatchProof turned ${next ? "on" : "off"}.`);
  showOnOffStatus();
  void vscode.window.showInformationMessage(
    next ? "PatchProof is on." : "PatchProof is off. Manual scans still work."
  );
}

function showWelcomeOnce(context: vscode.ExtensionContext): void {
  if (context.globalState.get<boolean>(WELCOMED_KEY, false)) {
    return;
  }
  void context.globalState.update(WELCOMED_KEY, true);
  void vscode.window
    .showInformationMessage(
      "PatchProof is on. Connect your account and tell it what you asked your AI.",
      "Connect account",
      "Set request"
    )
    .then((choice) => {
      if (choice === "Connect account") {
        void vscode.commands.executeCommand("patchproof.connect");
      } else if (choice === "Set request") {
        void vscode.commands.executeCommand("patchproof.setRequest");
      }
    });
}

export function activate(context: vscode.ExtensionContext): void {
  initLog(context);
  log("Activating PatchProof...");

  const cfg = getConfig();
  log(
    `Settings: enabled=${cfg.enabled}, apiUrl=${cfg.apiUrl}, projectName=${cfg.projectName}, scanOnSave=${cfg.scanOnSave}, ` +
      `languages=${cfg.languages.join(",")}, runSemgrep=${cfg.runSemgrep}, runRuff=${cfg.runRuff}, ` +
      `testCommand="${cfg.testCommand}", runTestsOnSave=${cfg.runTestsOnSave}`
  );

  initState(context);
  initAuth(context);
  initUi(context);
  initFixes(context);

  context.subscriptions.push(
    vscode.commands.registerCommand("patchproof.menu", () => showMenu()),
    vscode.commands.registerCommand("patchproof.toggle", () => toggleEnabled()),

    vscode.commands.registerCommand("patchproof.setRequest", async () => {
      log('Command "Set what I asked the AI" invoked.');
      const request = await promptForRequest(context);
      if (request === undefined) {
        return;
      }
      updateStatusBar();
      const shown = request || NOT_PROVIDED;
      void vscode.window.showInformationMessage(`PatchProof will check changes against: ${shown}`);
    }),

    vscode.commands.registerCommand("patchproof.scanFile", () => {
      log('Command "Scan current file" invoked.');
      const doc = vscode.window.activeTextEditor?.document;
      if (!doc) {
        void vscode.window.showInformationMessage("PatchProof: open a file to scan.");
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

    vscode.commands.registerCommand("patchproof.connect", () => connectAccount()),
    vscode.commands.registerCommand("patchproof.disconnect", () => disconnectAccount()),

    vscode.commands.registerCommand("patchproof.applyAllFixes", () => reviewAllFixes()),

    vscode.commands.registerCommand("patchproof.clearDismissed", async () => {
      await clearDismissals();
      log("All dismissed findings restored.");
      void vscode.window.showInformationMessage("PatchProof: all dismissed findings restored.");
    }),

    vscode.commands.registerCommand("patchproof.history", () => showHistoryPick()),
    vscode.commands.registerCommand("patchproof.clearHistory", async () => {
      await clearHistory();
      log("Scan history cleared.");
      void vscode.window.showInformationMessage("PatchProof: scan history cleared.");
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
        log(`Settings changed: enabled=${c.enabled}, apiUrl=${c.apiUrl}, projectName=${c.projectName}`);
        if (e.affectsConfiguration("patchproof.enabled")) {
          showOnOffStatus();
        }
      }
    })
  );
  log("Commands registered.");
  showWelcomeOnce(context);
  log("PatchProof activated.");
}

export function deactivate(): void {
  log("PatchProof deactivated.");
}
