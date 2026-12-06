"""Request/response models for the PatchProof scan engine."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

Category = Literal["scope", "hallucination", "regression", "security", "dependency"]
Severity = Literal["critical", "high", "medium", "low"]
ScopeStatus = Literal["in_scope", "out_of_scope", "unknown"]
Verdict = Literal["safe", "needs_review", "unsafe"]
Source = Literal["extension", "playground"]
Language = Literal["python", "javascript", "typescript", "java", "cpp", "c"]


class FileInput(BaseModel):
    path: str
    content: str = ""
    language: Language | None = None  # guessed from the extension when missing


class PytestResult(BaseModel):
    ran: bool = False
    passed: int = 0
    failed: int = 0
    failed_tests: list[str] = Field(default_factory=list)
    output: str = ""


class TestsResult(PytestResult):
    framework: Literal["pytest", "npm", "maven", "gradle", "ctest", "custom"] = "custom"
    command: str = ""


class LintResult(BaseModel):
    tool: Literal["ruff", "eslint"]
    output: str = ""


class ToolResults(BaseModel):
    ruff: str | None = None
    semgrep: str | None = None
    pytest: PytestResult | None = None
    lint: LintResult | None = None
    tests: TestsResult | None = None  # preferred over pytest when both are sent


class GitInfo(BaseModel):
    commit: str | None = None
    branch: str | None = None
    commit_message: str | None = None
    has_uncommitted_changes: bool | None = None


class ScanRequest(BaseModel):
    source: Literal["extension", "playground"] = "playground"
    project_name: str | None = "playground"
    # Optional here so the handler answers a missing/empty value with a clear 400 instead of FastAPI's 422.
    user_request: str | None = None
    files: list[FileInput] | None = None
    git_diff: str | None = None
    tool_results: ToolResults | None = None
    # Optional git context (sent by the VS Code extension) used to group the dashboard log by commit.
    git_commit: str | None = None
    git_branch: str | None = None
    git_commit_message: str | None = None
    git: GitInfo | None = None


class Fix(BaseModel):
    file: str
    start_line: int
    end_line: int
    replacement: str


class Finding(BaseModel):
    id: str = ""
    category: Category
    severity: Severity
    file: str = ""
    line: int | None = None
    title: str
    explanation: str = ""
    suggested_fix: str = ""
    fix: Fix | None = None


class Scope(BaseModel):
    status: ScopeStatus = "unknown"
    summary: str = ""
    out_of_scope_files: list[str] = Field(default_factory=list)


class Counts(BaseModel):
    critical: int = 0
    high: int = 0
    medium: int = 0
    low: int = 0


class ScanResult(BaseModel):
    scan_id: str
    report_url: str
    verdict: Verdict
    summary: str
    scope: Scope
    findings: list[Finding]
    correction_prompt: str
    counts: Counts


class ScanDetail(ScanResult):
    user_request: str
    project_name: str
    source: str
    created_at: datetime
    file_paths: list[str]
    is_owner: bool = False
    shared: bool = False
    git_commit: str | None = None
    git_branch: str | None = None
    git_commit_message: str | None = None
    git: GitInfo | None = None


class ScanListItem(BaseModel):
    scan_id: str
    project_name: str
    source: str
    verdict: Verdict
    counts: Counts
    user_request: str
    created_at: datetime
    git_commit: str | None = None
    git_branch: str | None = None
    git_commit_message: str | None = None
    git: GitInfo | None = None


class ScanPage(BaseModel):
    items: list[ScanListItem]
    total: int
    page: int
    page_size: int


class ShareUpdate(BaseModel):
    shared: bool


class DeleteResult(BaseModel):
    deleted: bool


class Stats(BaseModel):
    total_scans: int
    total_issues: int
    hallucinations_caught: int
    out_of_scope_caught: int
