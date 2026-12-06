import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import type { Finding, GitInfo, ScanResponse } from "./types";

const HISTORY_KEY = "patchproof.history";
const DISMISSED_KEY = "patchproof.dismissed";
const HISTORY_MAX = 50;

/** One scan result as used by the UI. */
export interface ScanEntry {
  id: string;
  time: string;
  result: ScanResponse;
  folderPath: string;
  userRequest: string;
  git?: GitInfo;
  /** Relative paths of the scanned files. */
  files: string[];
  /** One fingerprint per finding (same index as result.findings). */
  fingerprints: string[];
  /** Absolute path -> content at scan time (live scans only). */
  snapshots: Map<string, string>;
  /** Indexes of findings whose fix was applied. */
  applied: Set<number>;
  /** Opened from history: fixes disabled. */
  past: boolean;
}

/** What is stored in workspaceState for history. */
export interface StoredScan {
  scan_id: string;
  time: string;
  verdict: string;
  counts: ScanResponse["counts"];
  user_request: string;
  commit: string;
  branch: string;
  report_url: string;
  files: string[];
  folder: string;
  fingerprints: string[];
  result: ScanResponse;
}

export interface Dismissal {
  fingerprint: string;
  reason: string;
  title: string;
  file: string;
  category: string;
  time: string;
}

export interface FindingRef {
  entry: ScanEntry;
  index: number;
}

let ctx: vscode.ExtensionContext | undefined;
let latest: ScanEntry | undefined;
const entriesById = new Map<string, ScanEntry>();
/** Absolute file path -> findings shown inline for that file (from the newest scan covering it). */
const liveFindings = new Map<string, FindingRef[]>();
const changed = new vscode.EventEmitter<void>();

/** Fired whenever results, dismissals, applied fixes or history change. */
export const onDidChange = changed.event;

export function initState(context: vscode.ExtensionContext): void {
  ctx = context;
  context.subscriptions.push(changed);
}

export function fireChanged(): void {
  changed.fire();
}

// ---------- paths / fingerprints ----------

export function resolvePath(folderPath: string, file: string): string {
  return path.isAbsolute(file) ? path.normalize(file) : path.resolve(folderPath, file);
}

/** Absolute path if the file exists, otherwise undefined. */
export function resolveFile(folderPath: string, file: string): string | undefined {
  if (!file) {
    return undefined;
  }
  const full = resolvePath(folderPath, file);
  try {
    return fs.statSync(full).isFile() ? full : undefined;
  } catch {
    return undefined;
  }
}

function lineTextOf(abs: string | undefined, line: number | null, snapshots: Map<string, string>): string {
  if (!abs) {
    return "";
  }
  let content = snapshots.get(abs);
  if (content === undefined) {
    try {
      content = fs.readFileSync(abs, "utf8");
    } catch {
      return "";
    }
  }
  return (content.split(/\r?\n/)[(line ?? 1) - 1] ?? "").trim();
}

/** hash(file + category + title + trimmed text of the finding's line) */
export function fingerprintOf(f: Finding, folderPath: string, snapshots: Map<string, string>): string {
  const abs = f.file ? resolvePath(folderPath, f.file) : undefined;
  const text = lineTextOf(abs, f.line, snapshots);
  return crypto
    .createHash("sha1")
    .update([f.file ?? "", f.category ?? "", f.title ?? "", text].join("\u0000"))
    .digest("hex");
}

// ---------- entries ----------

export function createEntry(args: {
  result: ScanResponse;
  folderPath: string;
  userRequest: string;
  git?: GitInfo;
  files: string[];
  snapshots: Map<string, string>;
}): ScanEntry {
  const findings = Array.isArray(args.result.findings) ? args.result.findings : [];
  args.result.findings = findings;
  return {
    id: args.result.scan_id || crypto.randomUUID(),
    time: new Date().toISOString(),
    result: args.result,
    folderPath: args.folderPath,
    userRequest: args.userRequest,
    git: args.git,
    files: args.files,
    fingerprints: findings.map((f) => fingerprintOf(f, args.folderPath, args.snapshots)),
    snapshots: args.snapshots,
    applied: new Set(),
    past: false,
  };
}

export function getLatest(): ScanEntry | undefined {
  return latest;
}

export function getEntry(id: string): ScanEntry | undefined {
  return entriesById.get(id);
}

/** Makes this the latest result: updates inline findings, history, and notifies listeners. */
export async function setLatest(entry: ScanEntry): Promise<void> {
  latest = entry;
  entriesById.set(entry.id, entry);

  // Replace inline findings for the scanned files and for every file this result points at.
  for (const f of entry.files) {
    liveFindings.delete(resolvePath(entry.folderPath, f));
  }
  const fresh = new Map<string, FindingRef[]>();
  entry.result.findings.forEach((f, index) => {
    const abs = resolveFile(entry.folderPath, f.file);
    if (!abs) {
      return; // panel only
    }
    const list = fresh.get(abs) ?? [];
    list.push({ entry, index });
    fresh.set(abs, list);
  });
  for (const [abs, list] of fresh) {
    liveFindings.set(abs, list);
  }
  // Forget entries no longer referenced by any inline finding (keeps memory bounded).
  const used = new Set<string>([entry.id]);
  for (const list of liveFindings.values()) {
    list.forEach((r) => used.add(r.entry.id));
  }
  for (const id of Array.from(entriesById.keys())) {
    if (!used.has(id)) {
      entriesById.delete(id);
    }
  }
  await addToHistory(entry);
  fireChanged();
}

export function getLiveFindings(): ReadonlyMap<string, FindingRef[]> {
  return liveFindings;
}

export function isVisible(entry: ScanEntry, index: number): boolean {
  return !entry.applied.has(index) && !isDismissed(entry.fingerprints[index]);
}

export function visibleIndexes(entry: ScanEntry): number[] {
  return entry.result.findings.map((_, i) => i).filter((i) => isVisible(entry, i));
}

/** A fix can be previewed/applied: valid fix, live scan, and a snapshot of the fix's file. */
export function hasFix(entry: ScanEntry, index: number): boolean {
  const fix = entry.result.findings[index]?.fix;
  if (!fix || entry.past || entry.applied.has(index)) {
    return false;
  }
  const valid =
    typeof fix.file === "string" &&
    Number.isInteger(fix.start_line) &&
    Number.isInteger(fix.end_line) &&
    fix.start_line >= 1 &&
    fix.end_line >= fix.start_line &&
    typeof fix.replacement === "string";
  return valid && entry.snapshots.has(resolvePath(entry.folderPath, fix.file));
}

export function markApplied(entry: ScanEntry, index: number): void {
  entry.applied.add(index);
  fireChanged();
}

// ---------- dismissals ----------

export function getDismissals(): Dismissal[] {
  return ctx?.workspaceState.get<Dismissal[]>(DISMISSED_KEY, []) ?? [];
}

export function isDismissed(fingerprint: string | undefined): boolean {
  return !!fingerprint && getDismissals().some((d) => d.fingerprint === fingerprint);
}

export async function addDismissal(d: Dismissal): Promise<void> {
  const list = getDismissals().filter((x) => x.fingerprint !== d.fingerprint);
  list.push(d);
  await ctx?.workspaceState.update(DISMISSED_KEY, list);
  fireChanged();
}

export async function removeDismissal(fingerprint: string): Promise<void> {
  await ctx?.workspaceState.update(
    DISMISSED_KEY,
    getDismissals().filter((d) => d.fingerprint !== fingerprint)
  );
  fireChanged();
}

export async function clearDismissals(): Promise<void> {
  await ctx?.workspaceState.update(DISMISSED_KEY, []);
  fireChanged();
}

// ---------- history ----------

/** Newest first. */
export function getHistory(): StoredScan[] {
  return ctx?.workspaceState.get<StoredScan[]>(HISTORY_KEY, []) ?? [];
}

async function addToHistory(entry: ScanEntry): Promise<void> {
  const r = entry.result;
  const item: StoredScan = {
    scan_id: r.scan_id ?? entry.id,
    time: entry.time,
    verdict: r.verdict,
    counts: r.counts,
    user_request: entry.userRequest,
    commit: entry.git?.commit ?? "",
    branch: entry.git?.branch ?? "",
    report_url: r.report_url ?? "",
    files: entry.files,
    folder: entry.folderPath,
    fingerprints: entry.fingerprints,
    result: r,
  };
  const list = [item, ...getHistory()].slice(0, HISTORY_MAX);
  await ctx?.workspaceState.update(HISTORY_KEY, list);
}

export async function clearHistory(): Promise<void> {
  await ctx?.workspaceState.update(HISTORY_KEY, []);
  fireChanged();
}

/** Rebuilds a read-only entry from history (no snapshots, fixes disabled). */
export function entryFromStored(s: StoredScan): ScanEntry {
  return {
    id: `past-${s.scan_id}-${s.time}`,
    time: s.time,
    result: { ...s.result, findings: Array.isArray(s.result.findings) ? s.result.findings : [] },
    folderPath: s.folder,
    userRequest: s.user_request,
    git: s.commit || s.branch ? { commit: s.commit, branch: s.branch, commit_message: "", has_uncommitted_changes: false } : undefined,
    files: s.files,
    fingerprints: s.fingerprints ?? [],
    snapshots: new Map(),
    applied: new Set(),
    past: true,
  };
}
