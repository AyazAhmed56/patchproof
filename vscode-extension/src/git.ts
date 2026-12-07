import * as fs from "fs";
import * as path from "path";
import { isSkippedPath, languageForPath } from "./languages";
import { log } from "./log";
import { runCommand, warnNotInstalled } from "./tools";
import type { GitInfo, Language } from "./types";

const GIT_TIMEOUT = 20_000;
const MAX_FILES = 10;
const MAX_FILE_BYTES = 50 * 1024;

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^"|"$/g, ""))
    .filter((l) => l.length > 0);
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  const res = await runCommand("git", ["rev-parse", "--is-inside-work-tree"], cwd, GIT_TIMEOUT);
  if (res.notInstalled) {
    warnNotInstalled("git");
    return false;
  }
  const yes = res.ok && res.stdout.trim() === "true";
  if (!yes) {
    log(`Not a git repository: ${cwd}`);
  }
  return yes;
}

/** git diff HEAD -- <file>. Empty string if not a git repo or on error. */
export async function diffForFile(cwd: string, file: string): Promise<string> {
  if (!(await isGitRepo(cwd))) {
    return "";
  }
  const res = await runCommand("git", ["diff", "HEAD", "--", file], cwd, GIT_TIMEOUT);
  if (!res.ok) {
    log(`git diff for ${file} failed: ${res.stderr.trim()}`);
  }
  return res.stdout;
}

/** git diff HEAD. Empty string if not a git repo or on error. */
export async function fullDiff(cwd: string): Promise<string> {
  if (!(await isGitRepo(cwd))) {
    return "";
  }
  const res = await runCommand("git", ["diff", "HEAD"], cwd, GIT_TIMEOUT);
  if (!res.ok) {
    log(`git diff failed: ${res.stderr.trim()}`);
  }
  return res.stdout;
}

/**
 * Changed source files (relative to cwd) in the enabled languages: git diff --name-only HEAD
 * plus untracked files. Skips node_modules/dist/build/..., files over 50 KB and deleted files. Max 10.
 */
export async function changedFiles(cwd: string, languages: Language[]): Promise<string[]> {
  if (!(await isGitRepo(cwd))) {
    return [];
  }
  // --relative makes paths relative to cwd even if the workspace is a subfolder of the repo
  const diff = await runCommand("git", ["diff", "--name-only", "--relative", "HEAD"], cwd, GIT_TIMEOUT);
  if (!diff.ok) {
    log(`git diff --name-only HEAD failed (no commits yet?): ${diff.stderr.trim()}`);
  }
  const untracked = await runCommand("git", ["ls-files", "--others", "--exclude-standard"], cwd, GIT_TIMEOUT);

  const result: string[] = [];
  for (const file of new Set([...lines(diff.stdout), ...lines(untracked.stdout)])) {
    const lang = languageForPath(file);
    if (!lang || !languages.includes(lang) || isSkippedPath(file)) {
      continue;
    }
    let size: number;
    try {
      const st = fs.statSync(path.join(cwd, file));
      if (!st.isFile()) {
        continue;
      }
      size = st.size;
    } catch {
      continue; // deleted
    }
    if (size > MAX_FILE_BYTES) {
      log(`Skipping ${file}: larger than 50 KB.`);
      continue;
    }
    result.push(file);
    if (result.length >= MAX_FILES) {
      log("Reached the 10-file limit; remaining changed files are skipped.");
      break;
    }
  }
  return result;
}

/** Commit info for the request, or undefined when not in a git repo. */
export async function gitInfo(cwd: string): Promise<GitInfo | undefined> {
  if (!(await isGitRepo(cwd))) {
    return undefined;
  }
  const [commit, branch, message, status] = await Promise.all([
    runCommand("git", ["rev-parse", "--short", "HEAD"], cwd, GIT_TIMEOUT),
    runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], cwd, GIT_TIMEOUT),
    runCommand("git", ["log", "-1", "--pretty=%s"], cwd, GIT_TIMEOUT),
    runCommand("git", ["status", "--porcelain"], cwd, GIT_TIMEOUT),
  ]);
  return {
    commit: commit.ok ? commit.stdout.trim() : "",
    branch: branch.ok ? branch.stdout.trim() : "",
    commit_message: message.ok ? message.stdout.trim() : "",
    has_uncommitted_changes: status.ok && status.stdout.trim().length > 0,
  };
}
