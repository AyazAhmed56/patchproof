import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { getConfig } from "./config";
import { log } from "./log";
import { runShellCommand } from "./tools";
import type { PytestResult, TestsResult } from "./types";

const TEST_TIMEOUT = 180_000;
const OUTPUT_CHARS = 4000;

type Framework = "pytest" | "npm" | "maven" | "gradle" | "ctest" | "custom";

interface TestPlan {
  framework: Framework;
  command: string;
  cwd: string;
  /** Name shown in the "not installed" message. */
  tool: string;
}

export interface TestRun {
  tests: TestsResult;
  pytest: PytestResult;
}

const promptedTools = new Set<string>();

function exists(p: string): boolean {
  return fs.existsSync(p);
}

function fileContains(p: string, text: string): boolean {
  try {
    return fs.readFileSync(p, "utf8").includes(text);
  } catch {
    return false;
  }
}

function readPackageJson(cwd: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.join(cwd, "package.json"), "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function hasPytestSetup(cwd: string): boolean {
  return (
    exists(path.join(cwd, "tests")) ||
    exists(path.join(cwd, "test")) ||
    exists(path.join(cwd, "pytest.ini")) ||
    exists(path.join(cwd, "conftest.py")) ||
    fileContains(path.join(cwd, "pyproject.toml"), "[tool.pytest") ||
    fileContains(path.join(cwd, "setup.cfg"), "[tool:pytest]") ||
    fileContains(path.join(cwd, "tox.ini"), "[pytest]")
  );
}

function frameworkFromCommand(command: string): Framework {
  if (/pytest/.test(command)) {
    return "pytest";
  }
  if (/\b(npm|yarn|pnpm|npx|jest|vitest|mocha)\b/.test(command)) {
    return "npm";
  }
  if (/\bmvn\b/.test(command)) {
    return "maven";
  }
  if (/gradle/.test(command)) {
    return "gradle";
  }
  if (/\bctest\b/.test(command)) {
    return "ctest";
  }
  return "custom";
}

/** Picks the test command: the patchproof.testCommand setting, or "auto" detection. */
function planTests(cwd: string, changed: string[]): TestPlan | undefined {
  const cfg = getConfig();
  if (cfg.testCommand !== "auto") {
    const framework = frameworkFromCommand(cfg.testCommand);
    return { framework, command: cfg.testCommand, cwd, tool: cfg.testCommand.split(/\s+/)[0] };
  }
  if (changed.some((f) => f.toLowerCase().endsWith(".py")) && hasPytestSetup(cwd)) {
    return { framework: "pytest", command: cfg.pytestCommand, cwd, tool: "pytest" };
  }
  const pkg = readPackageJson(cwd);
  const scripts = pkg?.scripts as Record<string, unknown> | undefined;
  if (scripts && typeof scripts.test === "string") {
    return { framework: "npm", command: "npm test --silent", cwd, tool: "npm" };
  }
  if (exists(path.join(cwd, "pom.xml"))) {
    return { framework: "maven", command: "mvn -q test", cwd, tool: "Maven" };
  }
  if (exists(path.join(cwd, "build.gradle")) || exists(path.join(cwd, "build.gradle.kts"))) {
    const win = process.platform === "win32";
    const wrapper = exists(path.join(cwd, win ? "gradlew.bat" : "gradlew"));
    const command = wrapper ? (win ? "gradlew.bat test -q" : "./gradlew test -q") : "gradle test -q";
    return { framework: "gradle", command, cwd, tool: "Gradle" };
  }
  if (exists(path.join(cwd, "CMakeLists.txt")) && exists(path.join(cwd, "build"))) {
    return { framework: "ctest", command: "ctest --output-on-failure", cwd: path.join(cwd, "build"), tool: "CTest (CMake)" };
  }
  return undefined;
}

// ---------- parsing (best effort) ----------

function lastNumber(text: string, re: RegExp): number | undefined {
  const all = Array.from(text.matchAll(new RegExp(re.source, "g")));
  const last = all[all.length - 1];
  return last ? parseInt(last[1], 10) : undefined;
}

interface Parsed {
  passed?: number;
  failed?: number;
  failed_tests: string[];
}

function parsePytest(out: string): Parsed {
  const allLines = out.split(/\r?\n/);
  const summary = [...allLines].reverse().find((l) => /\d+ (passed|failed|errors?)\b/.test(l)) ?? "";
  const passed = lastNumber(summary, /(\d+) passed\b/);
  const failed = lastNumber(summary, /(\d+) failed\b/);
  const errors = lastNumber(summary, /(\d+) errors?\b/);
  return {
    passed: summary ? passed ?? 0 : undefined,
    failed: summary ? (failed ?? 0) + (errors ?? 0) : undefined,
    failed_tests: allLines
      .filter((l) => l.startsWith("FAILED "))
      .map((l) => l.slice("FAILED ".length).split(" - ")[0].trim()),
  };
}

function parseNpm(out: string): Parsed {
  // jest: "Tests: 1 failed, 3 passed"; vitest: "Tests  1 failed | 3 passed"; mocha: "3 passing", "1 failing"
  const passed = lastNumber(out, /(\d+) pass(?:ed|ing)\b/);
  const failed = lastNumber(out, /(\d+) fail(?:ed|ing)\b/);
  const failed_tests = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("● ") || /^(×|✕|FAIL)\s/.test(l))
    .map((l) => l.replace(/^(●|×|✕|FAIL)\s+/, ""));
  return {
    passed: passed ?? (failed !== undefined ? 0 : undefined),
    failed: failed ?? (passed !== undefined ? 0 : undefined),
    failed_tests: Array.from(new Set(failed_tests)),
  };
}

function parseMaven(out: string): Parsed {
  const m = Array.from(out.matchAll(/Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)/g)).pop();
  const failed_tests = out
    .split(/\r?\n/)
    .map((l) => l.match(/^\[ERROR\]\s+([\w.$]+[.#][\w$]+)[:(]/)?.[1])
    .filter((t): t is string => !!t);
  if (!m) {
    return { failed_tests };
  }
  const [run, failures, errors, skipped] = m.slice(1, 5).map((n) => parseInt(n, 10));
  return { passed: Math.max(0, run - failures - errors - skipped), failed: failures + errors, failed_tests };
}

function parseGradle(out: string): Parsed {
  const m = out.match(/(\d+) tests? completed, (\d+) failed/);
  const failed_tests = out
    .split(/\r?\n/)
    .map((l) => l.trim().match(/^(.+ > .+) FAILED$/)?.[1])
    .filter((t): t is string => !!t);
  if (!m) {
    return { failed_tests };
  }
  const total = parseInt(m[1], 10);
  const failed = parseInt(m[2], 10);
  return { passed: Math.max(0, total - failed), failed, failed_tests };
}

function parseCtest(out: string): Parsed {
  const m = out.match(/(\d+) tests failed out of (\d+)/);
  const failed_tests = out
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*\d+ - (.+?) \((Failed|Not Run|Timeout|SEGFAULT|Exception)/)?.[1])
    .filter((t): t is string => !!t);
  if (!m) {
    return { failed_tests };
  }
  const failed = parseInt(m[1], 10);
  return { passed: Math.max(0, parseInt(m[2], 10) - failed), failed, failed_tests };
}

function parse(framework: Framework, out: string): Parsed {
  switch (framework) {
    case "pytest":
      return parsePytest(out);
    case "npm":
      return parseNpm(out);
    case "maven":
      return parseMaven(out);
    case "gradle":
      return parseGradle(out);
    case "ctest":
      return parseCtest(out);
    default:
      return { failed_tests: [] };
  }
}

// ---------- install prompt ----------

function installCommand(tool: string): string | undefined {
  const p = process.platform;
  const pick = (mac: string, win: string, linux: string) => (p === "darwin" ? mac : p === "win32" ? win : linux);
  switch (tool) {
    case "pytest":
      return "python -m pip install pytest";
    case "npm":
      return pick("brew install node", "winget install -e --id OpenJS.NodeJS.LTS", "sudo apt-get install -y nodejs npm");
    case "Maven":
      return pick("brew install maven", "choco install maven", "sudo apt-get install -y maven");
    case "Gradle":
      return pick("brew install gradle", "choco install gradle", "sudo apt-get install -y gradle");
    case "CTest (CMake)":
      return pick("brew install cmake", "winget install -e --id Kitware.CMake", "sudo apt-get install -y cmake");
    default:
      return undefined;
  }
}

/** Shown once per tool per session; the terminal only opens after "Install now" is clicked. */
function promptInstall(tool: string): void {
  if (promptedTools.has(tool)) {
    return;
  }
  promptedTools.add(tool);
  const cmd = installCommand(tool);
  const buttons = cmd ? ["Install now", "Not now"] : ["Not now"];
  void vscode.window.showWarningMessage(`Tests not run: ${tool} is not installed.`, ...buttons).then((choice) => {
    if (choice === "Install now" && cmd) {
      log(`Opening terminal to install ${tool}: ${cmd}`);
      const term = vscode.window.createTerminal("PatchProof install");
      term.show();
      term.sendText(cmd, true);
    }
  });
}

// ---------- run ----------

export function testsNotRun(framework = "none", command = ""): TestsResult {
  return { framework, command, ran: false, passed: 0, failed: 0, failed_tests: [], output: "" };
}

export function pytestNotRun(): PytestResult {
  return { ran: false, passed: 0, failed: 0, failed_tests: [], output: "", exit_code: null };
}

function isToolMissing(plan: TestPlan, code: number | null, output: string): boolean {
  if (plan.framework === "pytest" && /No module named pytest/i.test(output)) {
    return true;
  }
  if (code !== 127 && code !== 9009) {
    return false;
  }
  // Only blame the test tool itself (e.g. "npm: command not found"), not a missing jest inside npm test.
  const bin = plan.command.split(/\s+/)[0].replace(/^\.\//, "");
  const escaped = bin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${escaped}[\\w.]*['"]?:? (command )?not found|'${escaped}[\\w.]*' is not recognized|${escaped}: not found`, "i").test(
    output
  ) || plan.framework === "pytest";
}

/**
 * Runs the project's tests. `changed` = relative paths of the files in this scan.
 * `offerInstall` shows the one-time "Tests not run" prompt (Deep Scan only).
 */
export async function runTests(cwd: string, changed: string[], offerInstall: boolean): Promise<TestRun> {
  const plan = planTests(cwd, changed);
  if (!plan) {
    log("Tests: no test setup detected; skipping.");
    return { tests: testsNotRun(), pytest: pytestNotRun() };
  }
  log(`Tests (${plan.framework}): running "${plan.command}" in ${plan.cwd}`);
  const res = await runShellCommand(plan.command, plan.cwd, TEST_TIMEOUT);
  const output = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ""}`;

  if (isToolMissing(plan, res.code, output)) {
    log(`Tests not run: ${plan.tool} is not installed.`);
    if (offerInstall) {
      promptInstall(plan.tool);
    }
    return { tests: testsNotRun(plan.framework, plan.command), pytest: pytestNotRun() };
  }

  const parsed = parse(plan.framework, output);
  let passed = parsed.passed ?? 0;
  let failed = parsed.failed ?? 0;
  if (parsed.passed === undefined && parsed.failed === undefined) {
    // Counts not parseable: fall back to the exit code.
    passed = 0;
    failed = res.code === 0 ? 0 : 1;
  }
  const tail = output.slice(-OUTPUT_CHARS);
  log(`Tests: ${passed} passed, ${failed} failed (exit ${res.code}).`);

  const tests: TestsResult = {
    framework: plan.framework,
    command: plan.command,
    ran: true,
    passed,
    failed,
    failed_tests: parsed.failed_tests,
    output: tail,
  };
  const pytest: PytestResult =
    plan.framework === "pytest"
      ? { ran: true, passed, failed, failed_tests: parsed.failed_tests, output: tail, exit_code: res.code }
      : pytestNotRun();
  return { tests, pytest };
}
