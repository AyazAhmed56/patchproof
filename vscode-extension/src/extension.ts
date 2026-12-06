import * as vscode from "vscode";
import { getConfig } from "./config";
import { runDeepScan } from "./deepScan";
import { initLog, log } from "./log";

export const USER_REQUEST_KEY = "patchproof.userRequest";
const REQUEST_PROMPT = "What did you ask your AI to do?";
const NOT_PROVIDED = "(not provided)";

/** Opens the request input box pre-filled with the saved value. Returns undefined if cancelled. */
async function promptForRequest(context: vscode.ExtensionContext): Promise<string | undefined> {
  const current = context.workspaceState.get<string>(USER_REQUEST_KEY, "");
  const value = await vscode.window.showInputBox({
    title: "PatchProof",
    prompt: REQUEST_PROMPT,
    placeHolder: "e.g. Add a logout button to the header",
    value: current,
    ignoreFocusOut: true,
  });
  if (value === undefined) {
    log("Request input cancelled.");
    return undefined;
  }
  const trimmed = value.trim();
  await context.workspaceState.update(USER_REQUEST_KEY, trimmed);
  log(`Saved user request: "${trimmed}"`);
  return trimmed;
}

/**
 * Returns the saved user request. If none is saved, asks for it;
 * if the user cancels (or leaves it empty), returns "(not provided)".
 */
export async function getUserRequest(context: vscode.ExtensionContext): Promise<string> {
  const saved = context.workspaceState.get<string>(USER_REQUEST_KEY, "").trim();
  if (saved) {
    return saved;
  }
  log("No user request saved yet; asking for it.");
  const entered = await promptForRequest(context);
  return entered ? entered : NOT_PROVIDED;
}

function comingSoon(commandName: string): void {
  log(`Command "${commandName}" invoked (coming soon).`);
  void vscode.window.showInformationMessage(`PatchProof: ${commandName}: Coming soon.`);
}

export function activate(context: vscode.ExtensionContext): void {
  initLog(context);
  log("Activating PatchProof...");

  const diagnostics = vscode.languages.createDiagnosticCollection("patchproof");
  context.subscriptions.push(diagnostics);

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

    vscode.commands.registerCommand("patchproof.scanFile", () => comingSoon("Scan current file")),
    vscode.commands.registerCommand("patchproof.deepScan", async () => {
      log('Command "Deep Scan (all changes + tests)" invoked.');
      const request = await getUserRequest(context);
      await runDeepScan(context, diagnostics, request);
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
