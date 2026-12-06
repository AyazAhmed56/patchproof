import * as vscode from "vscode";
import { getConfig } from "./config";
import { log } from "./log";

const SECRET_KEY = "patchproof.apiKey";
let ctx: vscode.ExtensionContext | undefined;

export function initAuth(context: vscode.ExtensionContext): void {
  ctx = context;
}

/** The stored PatchProof key (from VS Code SecretStorage). Never log it. */
export async function getKey(): Promise<string | undefined> {
  const key = await ctx?.secrets.get(SECRET_KEY);
  return key ? key : undefined;
}

export async function hasKey(): Promise<boolean> {
  return (await getKey()) !== undefined;
}

/** Opens <apiUrl>/settings, then asks for the key and stores it in SecretStorage. */
export async function connectAccount(): Promise<void> {
  if (!ctx) {
    return;
  }
  const url = `${getConfig().apiUrl}/settings`;
  log(`Connect account: opening ${url}`);
  await vscode.env.openExternal(vscode.Uri.parse(url));
  const value = await vscode.window.showInputBox({
    title: "PatchProof",
    prompt: "Paste your PatchProof key (starts with pp_)",
    password: true,
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim().startsWith("pp_") ? undefined : "The key starts with pp_"),
  });
  if (value === undefined) {
    log("Connect account cancelled.");
    return;
  }
  await ctx.secrets.store(SECRET_KEY, value.trim());
  log("PatchProof key saved (secret storage).");
  void vscode.window.showInformationMessage("PatchProof: account connected.");
}

export async function disconnectAccount(): Promise<void> {
  if (!ctx) {
    return;
  }
  await ctx.secrets.delete(SECRET_KEY);
  log("PatchProof key deleted.");
  void vscode.window.showInformationMessage("PatchProof: account disconnected.");
}

/** Shows a message with a "Connect" button that starts the connect flow. */
export function promptConnect(message: string): void {
  void vscode.window.showWarningMessage(message, "Connect").then((choice) => {
    if (choice === "Connect") {
      void connectAccount();
    }
  });
}
