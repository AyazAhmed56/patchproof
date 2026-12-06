import * as path from "path";
import * as vscode from "vscode";
import type { Language } from "./types";

export const ALL_LANGUAGES: Language[] = ["python", "javascript", "typescript", "java", "cpp", "c"];

export interface PatchProofConfig {
  enabled: boolean;
  apiUrl: string;
  projectName: string;
  scanOnSave: boolean;
  runSemgrep: boolean;
  runRuff: boolean;
  pytestCommand: string;
  testCommand: string;
  runTestsOnSave: boolean;
  languages: Language[];
}

const DEFAULT_API_URL = "https://ai-patch-check.emergent.host";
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
  const langs = cfg.get<string[]>("languages", ALL_LANGUAGES);

  return {
    enabled: cfg.get<boolean>("enabled", true),
    apiUrl: apiUrl || DEFAULT_API_URL,
    projectName: projectName || getWorkspaceName(),
    scanOnSave: cfg.get<boolean>("scanOnSave", true),
    runSemgrep: cfg.get<boolean>("runSemgrep", false),
    runRuff: cfg.get<boolean>("runRuff", false),
    pytestCommand: cfg.get<string>("pytestCommand", DEFAULT_PYTEST).trim() || DEFAULT_PYTEST,
    testCommand: cfg.get<string>("testCommand", "auto").trim() || "auto",
    runTestsOnSave: cfg.get<boolean>("runTestsOnSave", false),
    languages: (Array.isArray(langs) ? langs : ALL_LANGUAGES).filter((l): l is Language =>
      (ALL_LANGUAGES as string[]).includes(l)
    ),
  };
}
