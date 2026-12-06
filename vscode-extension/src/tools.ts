import { exec, execFile } from "child_process";
import * as vscode from "vscode";
import { log } from "./log";

export interface CommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
  notInstalled: boolean;
}

const MAX_BUFFER = 10 * 1024 * 1024;
const warnedTools = new Set<string>();

function toResult(err: Error | null, stdout: unknown, stderr: unknown, viaShell: boolean): CommandResult {
  const out = String(stdout ?? "");
  const errText = String(stderr ?? "");
  if (!err) {
    return { ok: true, stdout: out, stderr: errText, code: 0, notInstalled: false };
  }
  const e = err as Error & { code?: unknown; killed?: boolean };
  const code = typeof e.code === "number" ? e.code : null;
  // ENOENT from execFile; 127 (sh) / 9009 (cmd.exe) = command not found when run through a shell
  const notInstalled = e.code === "ENOENT" || (viaShell && (code === 127 || code === 9009));
  const timedOut = e.killed === true && code === null && !notInstalled;
  const stderrOut = errText || (timedOut ? "Timed out." : e.message);
  // Non-zero exit is normal for ruff / semgrep / pytest with findings: stdout is still returned.
  return { ok: false, stdout: out, stderr: stderrOut, code, notInstalled };
}

/** Runs an executable with arguments (no shell). Never throws. */
export function runCommand(command: string, args: string[], cwd: string, timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    try {
      execFile(
        command,
        args,
        { cwd, timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true },
        (err, stdout, stderr) => resolve(toResult(err, stdout, stderr, false))
      );
    } catch (err) {
      resolve(toResult(err as Error, "", "", false));
    }
  });
}

/** Runs a full command string through the system shell (used for the pytest command). Never throws. */
export function runShellCommand(command: string, cwd: string, timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    try {
      exec(
        command,
        { cwd, timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true },
        (err, stdout, stderr) => resolve(toResult(err, stdout, stderr, true))
      );
    } catch (err) {
      resolve(toResult(err as Error, "", "", true));
    }
  });
}

/** Shows the "not found" message once per session per tool. */
export function warnNotInstalled(tool: string): void {
  log(`${tool} not found; continuing without it.`);
  if (warnedTools.has(tool)) {
    return;
  }
  warnedTools.add(tool);
  void vscode.window.showWarningMessage(
    `PatchProof: ${tool} not found. Install it for full checks: pip install semgrep ruff pytest`
  );
}
