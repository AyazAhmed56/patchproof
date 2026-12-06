// Hand-written mirrors of backend/models/scan.py - keep both sides in sync in the same edit.

export type Category = "scope" | "hallucination" | "regression" | "security" | "dependency";
export type Severity = "critical" | "high" | "medium" | "low";
export type ScopeStatus = "in_scope" | "out_of_scope" | "unknown";
export type Verdict = "safe" | "needs_review" | "unsafe";
export type Source = "extension" | "playground";
export type Language = "python" | "javascript" | "typescript" | "java" | "cpp" | "c";

export interface FileInput {
  path: string;
  content: string;
  language?: Language | null;
}

export interface PytestResult {
  ran: boolean;
  passed: number;
  failed: number;
  failed_tests: string[];
  output: string;
}

export interface TestsResult extends PytestResult {
  framework: "pytest" | "npm" | "maven" | "gradle" | "ctest" | "custom";
  command: string;
}

export interface LintResult {
  tool: "ruff" | "eslint";
  output: string;
}

export interface ToolResults {
  ruff?: string | null;
  semgrep?: string | null;
  pytest?: PytestResult | null;
  lint?: LintResult | null;
  tests?: TestsResult | null;
}

export interface GitObject {
  commit: string | null;
  branch: string | null;
  commit_message: string | null;
  has_uncommitted_changes: boolean | null;
}

export interface ScanRequest {
  source: Source;
  project_name: string;
  user_request: string;
  files: FileInput[];
  git_diff?: string | null;
  tool_results?: ToolResults | null;
  git_commit?: string | null;
  git_branch?: string | null;
  git_commit_message?: string | null;
  git?: Partial<GitObject> | null;
}

export interface Fix {
  file: string;
  start_line: number;
  end_line: number;
  replacement: string;
}

export interface Finding {
  id: string;
  category: Category;
  severity: Severity;
  file: string;
  line: number | null;
  title: string;
  explanation: string;
  suggested_fix: string;
  fix?: Fix | null;
}

export interface Scope {
  status: ScopeStatus;
  summary: string;
  out_of_scope_files: string[];
}

export interface Counts {
  critical: number;
  high: number;
  medium: number;
  low: number;
}

export interface ScanResult {
  scan_id: string;
  report_url: string;
  verdict: Verdict;
  summary: string;
  scope: Scope;
  findings: Finding[];
  correction_prompt: string;
  counts: Counts;
}

export interface GitInfo {
  git_commit: string | null;
  git_branch: string | null;
  git_commit_message: string | null;
  git?: GitObject | null;
}

export interface ScanDetail extends ScanResult, GitInfo {
  user_request: string;
  project_name: string;
  source: string;
  created_at: string;
  file_paths: string[];
  is_owner: boolean;
  shared: boolean;
}

export interface ScanListItem extends GitInfo {
  scan_id: string;
  project_name: string;
  source: string;
  verdict: Verdict;
  counts: Counts;
  user_request: string;
  created_at: string;
}

export interface ScanPage {
  items: ScanListItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface ShareUpdate {
  shared: boolean;
}

export interface DeleteResult {
  deleted: boolean;
}

export interface MeProfile {
  user_id: string;
  name: string | null;
}

export interface ApiKeyInfo {
  has_key: boolean;
  created_at: string | null;
  last_used_at: string | null;
}

export interface NewApiKey {
  key: string;
  created_at: string;
}

export interface ActivityDay {
  date: string;
  safe: number;
  needs_review: number;
  unsafe: number;
}

export interface ProjectSummary {
  project_name: string;
  scan_count: number;
  latest_verdict: Verdict;
  last_scan_at: string;
}

export interface MeStats {
  total_scans: number;
  total_issues: number;
  hallucinations_caught: number;
  out_of_scope_caught: number;
  safe_rate: number;
  last_scan_at: string | null;
  activity: ActivityDay[];
  projects: ProjectSummary[];
}

export interface Stats {
  total_scans: number;
  total_issues: number;
  hallucinations_caught: number;
  out_of_scope_caught: number;
}
