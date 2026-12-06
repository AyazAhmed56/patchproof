"""Request/response models for the PatchProof scan engine."""

import json
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

Category = Literal["scope", "hallucination", "regression", "security", "dependency"]
Severity = Literal["critical", "high", "medium", "low"]
ScopeStatus = Literal["in_scope", "out_of_scope", "unknown"]
Verdict = Literal["safe", "needs_review", "unsafe"]
Source = Literal["extension", "playground"]
Language = Literal["python", "javascript", "typescript", "java", "cpp", "c"]


class FileInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    path: str
    content: str = ""
    language: Language | None = None  # guessed from the extension when missing

    @field_validator("language", mode="before")
    @classmethod
    def unknown_language(cls, v: Any) -> Any:
        # An unsupported language is guessed from the extension instead of failing the request.
        return v if v in ("python", "javascript", "typescript", "java", "cpp", "c") else None


class PytestResult(BaseModel):
    model_config = ConfigDict(extra="ignore")

    ran: bool | None = False
    passed: int | None = 0
    failed: int | None = 0
    failed_tests: list[str] | None = Field(default_factory=list)
    output: str | None = ""


TEST_FRAMEWORKS = ("pytest", "npm", "maven", "gradle", "ctest", "custom")


class TestsResult(PytestResult):
    framework: str | None = "custom"  # unknown values become "custom"
    command: str | None = ""


class LintResult(BaseModel):
    model_config = ConfigDict(extra="ignore")

    tool: str | None = None
    output: str | None = ""


def _ran_false(v: Any) -> bool:
    return isinstance(v, dict) and v.get("ran") is False


def _as_text(v: Any) -> str:
    if v is None:
        return ""
    return v if isinstance(v, str) else json.dumps(v)


def _tool_text(v: Any, wrap_results: bool) -> str | None:
    """ruff/semgrep: a string works as before; an object with ran == false is ignored;
    an object with results is turned back into that tool's JSON text."""
    if v is None or _ran_false(v):
        return None
    if isinstance(v, str):
        return v or None
    if isinstance(v, list):
        return json.dumps({"results": v} if wrap_results else v) if v else None
    if isinstance(v, dict):
        results = v.get("results")
        if isinstance(results, list):
            return json.dumps({"results": results} if wrap_results else results) if results else None
        for key in ("output", "stdout", "raw"):
            if isinstance(v.get(key), str) and v[key]:
                return v[key]
    return None


def _clean(v: dict) -> dict:
    return {k: val for k, val in v.items() if val is not None}


class ToolResults(BaseModel):
    """Every field accepts any shape so the request is never rejected because of tool output."""

    model_config = ConfigDict(extra="ignore")

    ruff: Any = None
    semgrep: Any = None
    pytest: Any = None
    lint: Any = None
    tests: Any = None  # preferred over pytest when both are sent

    @field_validator("ruff", mode="after")
    @classmethod
    def norm_ruff(cls, v: Any) -> str | None:
        return _tool_text(v, wrap_results=False)

    @field_validator("semgrep", mode="after")
    @classmethod
    def norm_semgrep(cls, v: Any) -> str | None:
        return _tool_text(v, wrap_results=True)

    @field_validator("lint", mode="after")
    @classmethod
    def norm_lint(cls, v: Any) -> LintResult | None:
        if not isinstance(v, dict) or _ran_false(v):
            return None
        tool = v.get("tool")
        if tool not in ("ruff", "eslint"):
            return None
        output = _tool_text(v.get("output"), wrap_results=False) if not isinstance(v.get("output"), str) else v["output"]
        if output is None and "results" in v:
            output = _tool_text(v, wrap_results=False)
        return LintResult(tool=tool, output=output or "")

    @field_validator("pytest", mode="after")
    @classmethod
    def norm_pytest(cls, v: Any) -> PytestResult | None:
        return cls.tests_result(v, PytestResult)

    @field_validator("tests", mode="after")
    @classmethod
    def norm_tests(cls, v: Any) -> TestsResult | None:
        return cls.tests_result(v, TestsResult)

    @staticmethod
    def tests_result(v: Any, model: type[PytestResult]) -> Any:
        # Ignored when not an object or when ran is not true.
        if not isinstance(v, dict) or not v.get("ran"):
            return None
        data = _clean(v)
        if "output" in data:
            data["output"] = _as_text(data["output"])
        if isinstance(data.get("failed_tests"), list):
            data["failed_tests"] = [_as_text(t) for t in data["failed_tests"]]
        else:
            data.pop("failed_tests", None)
        if model is TestsResult:
            framework = str(data.get("framework") or "").lower()
            data["framework"] = framework if framework in TEST_FRAMEWORKS else "custom"
        try:
            r = model.model_validate(data)
        except ValidationError:
            return None
        # Fill any missing values so the rest of the scan code can rely on them.
        return r.model_copy(update={
            "ran": True,
            "passed": r.passed or 0,
            "failed": r.failed or 0,
            "failed_tests": r.failed_tests or [],
            "output": r.output or "",
        })


class GitInfo(BaseModel):
    model_config = ConfigDict(extra="ignore")

    commit: str | None = None
    branch: str | None = None
    commit_message: str | None = None
    has_uncommitted_changes: bool | None = None


class ScanRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    source: Literal["extension", "playground"] = "playground"
    project_name: str | None = "playground"
    # Required: the handler answers a missing/empty value with a clear 400 instead of FastAPI's 422.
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
