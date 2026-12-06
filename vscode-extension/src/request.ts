import * as vscode from "vscode";
import { log } from "./log";

export const USER_REQUEST_KEY = "patchproof.userRequest";
export const NOT_PROVIDED = "(not provided)";
const REQUEST_PROMPT = "What did you ask your AI to do?";

/** Opens the request input box pre-filled with the saved value. Returns undefined if cancelled. */
export async function promptForRequest(context: vscode.ExtensionContext): Promise<string | undefined> {
  const current = context.workspaceState.get<string>(USER_REQUEST_KEY, "");
  const value = await vscode.window.showInputBox({
    title: "PatchProof",
    prompt: REQUEST_PROMPT,
    placeHolder: "e.g. Add a dark mode toggle to settings",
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
