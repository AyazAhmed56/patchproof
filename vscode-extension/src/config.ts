import * as path from "path";
import * as vscode from "vscode";

export interface PatchProofConfig {
  apiUrl: string;
  projectName: string;
  scanOnSave: boolean;
  runSemgrep: boolean;
  runRuff: boolean;
  pytestCommand: string;
}

const DEFAULT_API_URL = "https://REPLACE-ME.emergent.host";
const DEFAULT_PYTEST = "python -m pytest -q --tb=short -p no:cacheprovider";

/** Name of the first workspace folder, or "untitled" when no folder is open. */
export function getWorkspaceName(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return "untitled";
  }
  return folder.name || path.basename(folder.uri.fsPath);
}

/** Reads the current PatchProof settings (always fresh, so edits apply immediately). */
export function getConfig(): PatchProofConfig {
  const cfg = vscode.workspace.getConfiguration("patchproof");
  const apiUrl = cfg.get<string>("apiUrl", DEFAULT_API_URL).trim().replace(/\/+$/, "");
  const projectName = cfg.get<string>("projectName", "").trim();

  return {
    apiUrl: apiUrl || DEFAULT_API_URL,
    projectName: projectName || getWorkspaceName(),
    scanOnSave: cfg.get<boolean>("scanOnSave", true),
    runSemgrep: cfg.get<boolean>("runSemgrep", true),
    runRuff: cfg.get<boolean>("runRuff", true),
    pytestCommand: cfg.get<string>("pytestCommand", DEFAULT_PYTEST).trim() || DEFAULT_PYTEST,
  };
}
