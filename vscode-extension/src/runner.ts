import { exec, execFile } from "child_process";

export interface RunResult {
  /** Process exit code; null if the process never ran or was killed. */
  code: number | null;
  stdout: string;
  stderr: string;
  /** The executable could not be found. */
  notFound: boolean;
  timedOut: boolean;
}

const MAX_BUFFER = 50 * 1024 * 1024;

function toResult(err: Error | null, stdout: string, stderr: string, viaShell: boolean): RunResult {
  if (!err) {
    return { code: 0, stdout, stderr, notFound: false, timedOut: false };
  }
  const e = err as Error & { code?: unknown; killed?: boolean; signal?: string | null };
  const code = typeof e.code === "number" ? e.code : null;
  // ENOENT = binary missing (execFile); 127 / 9009 = "command not found" from sh / cmd.exe
  const notFound = e.code === "ENOENT" || (viaShell && (code === 127 || code === 9009));
  const timedOut = e.killed === true && code === null && !notFound;
  return { code, stdout: stdout ?? "", stderr: stderr || e.message, notFound, timedOut };
}

/** Runs an executable with arguments (no shell, so file names need no quoting). */
export function runFile(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { cwd, timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true },
      (err, stdout, stderr) => resolve(toResult(err, String(stdout), String(stderr), false))
    );
  });
}

/** Runs a full command line through the system shell (used for the user's pytest command). */
export function runShell(command: string, cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    exec(
      command,
      { cwd, timeout: timeoutMs, maxBuffer: MAX_BUFFER, windowsHide: true },
      (err, stdout, stderr) => resolve(toResult(err, String(stdout), String(stderr), true))
    );
  });
}
