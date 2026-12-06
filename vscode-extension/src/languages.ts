import * as path from "path";
import type { Language } from "./types";

const EXTENSIONS: Record<Language, string[]> = {
  python: [".py"],
  javascript: [".js", ".jsx", ".mjs", ".cjs"],
  typescript: [".ts", ".tsx"],
  java: [".java"],
  cpp: [".cpp", ".cc", ".cxx", ".hpp", ".hh", ".h"],
  c: [".c"],
};

const LANGUAGE_IDS: Record<string, Language> = {
  python: "python",
  javascript: "javascript",
  javascriptreact: "javascript",
  typescript: "typescript",
  typescriptreact: "typescript",
  java: "java",
  cpp: "cpp",
  c: "c",
};

export const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "target", ".venv", "venv", "__pycache__"]);

/** Maps a VS Code languageId to a supported language. */
export function languageForId(languageId: string): Language | undefined {
  return LANGUAGE_IDS[languageId];
}

/** Maps a file path (by extension) to a supported language. */
export function languageForPath(file: string): Language | undefined {
  const ext = path.extname(file).toLowerCase();
  for (const [lang, exts] of Object.entries(EXTENSIONS) as Array<[Language, string[]]>) {
    if (exts.includes(ext)) {
      return lang;
    }
  }
  return undefined;
}

/** True if any folder in the relative path is one we never scan (node_modules, dist, ...). */
export function isSkippedPath(rel: string): boolean {
  return rel.split(/[\\/]/).slice(0, -1).some((seg) => SKIP_DIRS.has(seg));
}
