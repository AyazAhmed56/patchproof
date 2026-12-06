"""Models for the signed-in user's own data: profile, VS Code key, personal stats."""

from datetime import datetime

from pydantic import BaseModel

from models.scan import Verdict


class MeProfile(BaseModel):
    user_id: str
    name: str | None = None


class NameUpdate(BaseModel):
    name: str


class ApiKeyInfo(BaseModel):
    has_key: bool
    created_at: datetime | None = None
    last_used_at: datetime | None = None


class NewApiKey(BaseModel):
    key: str  # shown once; only its hash is stored
    created_at: datetime


class ActivityDay(BaseModel):
    date: str  # YYYY-MM-DD in the caller's time zone
    safe: int = 0
    needs_review: int = 0
    unsafe: int = 0


class ProjectSummary(BaseModel):
    project_name: str
    scan_count: int
    latest_verdict: Verdict
    last_scan_at: datetime


class MeStats(BaseModel):
    total_scans: int
    total_issues: int
    hallucinations_caught: int
    out_of_scope_caught: int
    safe_rate: int  # % of scans with verdict "safe"
    last_scan_at: datetime | None = None
    activity: list[ActivityDay]
    projects: list[ProjectSummary]
