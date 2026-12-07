/** Types shared across modules (request + response of POST /api/scan). */

export type Language = "python" | "javascript" | "typescript" | "java" | "cpp" | "c";

export interface ScanFile {
  path: string;
  content: string;
  language: Language;
}

export interface PytestResult {
  ran: boolean;
  passed: number;
  failed: number;
  failed_tests: string[];
  output: string;
  exit_code: number | null;
}

export type TestFramework = "pytest" | "npm" | "maven" | "gradle" | "ctest" | "custom";

export interface TestsResult {
  framework: TestFramework;
  command: string;
  ran: boolean;
  passed: number;
  failed: number;
  failed_tests: string[];
  output: string;
}

export interface EslintResult {
  tool: "eslint";
  output: string;
}

export interface GitInfo {
  commit: string;
  branch: string;
  commit_message: string;
  has_uncommitted_changes: boolean;
}

export interface ScanRequest {
  source: "extension";
  project_name: string;
  user_request: string;
  files: ScanFile[];
  git_diff: string;
  git?: GitInfo;
  /** Each key is present only when that tool actually ran. */
  tool_results: {
    /** Raw ruff JSON stdout. */
    ruff?: string;
    /** Raw semgrep JSON stdout. */
    semgrep?: string;
    pytest?: PytestResult;
    tests?: TestsResult;
    lint?: EslintResult;
  };
}

export type Verdict = "safe" | "needs_review" | "unsafe";
export type Category = "scope" | "hallucination" | "regression" | "security" | "dependency";
export type Severity = "critical" | "high" | "medium" | "low";

export interface Fix {
  file: string;
  /** 1-based, inclusive. */
  start_line: number;
  end_line: number;
  /** Full new text for those lines. */
  replacement: string;
}

export interface Finding {
  id: string;
  category: Category;
  severity: Severity;
  file: string;
  /** 1-based, or null when the finding is not tied to a line. */
  line: number | null;
  title: string;
  explanation: string;
  suggested_fix: string;
  fix?: Fix | null;
}

export interface ScanResponse {
  scan_id: string;
  report_url: string;
  verdict: Verdict;
  summary: string;
  scope: {
    status: "in_scope" | "out_of_scope" | "unknown";
    summary: string;
    out_of_scope_files: string[];
  };
  findings: Finding[];
  correction_prompt: string;
  counts: { critical: number; high: number; medium: number; low: number };
}
