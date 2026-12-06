"""PatchProof scan endpoints.

POST /api/scan, GET /api/scans (own scans, filtered + paginated), GET/DELETE /api/scans/{scan_id},
PATCH /api/scans/{scan_id}/share, GET /api/stats (public totals).
"""

import os
import re
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from clerk_auth import require_user
from lib.auth import client_ip, optional_user_id, user_id_from_api_key
from lib.db import db
from lib.languages import language_of
from lib.rate_limit import check_scan_rate
from lib.scan_engine import run_engine
from lib.server_tools import safe_relative_path
from models.scan import (
    DeleteResult,
    FileInput,
    GitInfo,
    ScanDetail,
    ScanListItem,
    ScanPage,
    ScanRequest,
    ScanResult,
    ShareUpdate,
    Source,
    Stats,
    Verdict,
)

router = APIRouter()

MAX_FILES = 10
MAX_FILE_CHARS = 50_000
MAX_DIFF_CHARS = 30_000
MAX_TEST_OUTPUT_CHARS = 4_000
MAX_REQUEST_CHARS = 2_000
SCAN_ID_BYTES = 12  # token_urlsafe(12) -> 16 URL-safe characters, not guessable
EXTENSION_KEY_REQUIRED = "Connect your PatchProof account: run 'PatchProof: Connect account' in VS Code."
LIST_PROJECTION = {
    "_id": 0, "scan_id": 1, "project_name": 1, "source": 1, "verdict": 1, "counts": 1, "user_request": 1,
    "created_at": 1, "git_commit": 1, "git_branch": 1, "git_commit_message": 1, "git": 1,
}


def _new_scan_id() -> str:
    return secrets.token_urlsafe(SCAN_ID_BYTES)


def _report_url(scan_id: str) -> str:
    base = os.environ.get("PUBLIC_APP_URL", "").strip().rstrip("/")
    return f"{base}/report/{scan_id}"  # empty base -> relative "/report/<scan_id>"


def _aware(dt: datetime) -> datetime:
    """Motor returns naive UTC datetimes; tag them so they serialise with an offset."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def _clip(value: str | None, limit: int) -> str | None:
    return (value or "").strip()[:limit] or None


async def _owned_scan(scan_id: str, user_id: str) -> dict:
    doc = await db.scans.find_one({"scan_id": scan_id, "owner_id": user_id}, {"_id": 0, "scan_id": 1})
    if not doc:
        raise HTTPException(404, "Scan not found")  # "not yours" looks the same as "doesn't exist"
    return doc


@router.post("/scan", response_model=ScanResult)
async def create_scan(req: ScanRequest, request: Request) -> ScanResult:
    # Owner: a valid VS Code key, else the signed-in browser session, else nobody (anonymous playground).
    owner_id = await user_id_from_api_key(request.headers.get("x-patchproof-key"))
    if owner_id is None:
        if req.source == "extension":
            raise HTTPException(401, EXTENSION_KEY_REQUIRED)
        owner_id = await optional_user_id(request)

    user_request = (req.user_request or "").strip()[:MAX_REQUEST_CHARS]
    if not user_request:
        raise HTTPException(400, "user_request is required: describe what you asked your AI coding assistant to do.")
    if not req.files:
        raise HTTPException(400, "files is required: send at least one {path, content} item.")
    if len(req.files) > MAX_FILES:
        raise HTTPException(400, f"Too many files: send at most {MAX_FILES} (got {len(req.files)}).")
    for f in req.files:
        if safe_relative_path(f.path) is None:
            raise HTTPException(400, f"Invalid file path: {f.path[:200]!r}. Use a relative path without '..'.")

    await check_scan_rate(f"user:{owner_id}" if owner_id else f"ip:{client_ip(request)}")

    files = [
        FileInput(path=f.path, content=f.content[:MAX_FILE_CHARS], language=language_of(f))  # type: ignore[arg-type]
        for f in req.files
    ]
    git_diff = (req.git_diff or "")[:MAX_DIFF_CHARS] or None
    project_name = (req.project_name or "").strip() or "playground"
    tool_results = req.tool_results
    if tool_results:
        # Cap test output; copies keep the caller's object untouched.
        updates = {
            name: getattr(tool_results, name).model_copy(update={"output": getattr(tool_results, name).output[:MAX_TEST_OUTPUT_CHARS]})
            for name in ("pytest", "tests")
            if getattr(tool_results, name) is not None
        }
        tool_results = tool_results.model_copy(update=updates)
    # `git` object wins; the older flat git_* fields still work.
    git = GitInfo(
        commit=_clip(req.git.commit if req.git and req.git.commit else req.git_commit, 64),
        branch=_clip(req.git.branch if req.git and req.git.branch else req.git_branch, 200),
        commit_message=_clip(req.git.commit_message if req.git and req.git.commit_message else req.git_commit_message, 500),
        has_uncommitted_changes=req.git.has_uncommitted_changes if req.git else None,
    )
    has_git = any(v is not None for v in git.model_dump().values())

    result = await run_engine(user_request, files, git_diff, tool_results)

    scan_id = _new_scan_id()
    await db.scans.insert_one(
        {
            "scan_id": scan_id,
            "created_at": datetime.now(timezone.utc),
            "owner_id": owner_id,
            "shared": False,
            # request
            "source": req.source,
            "project_name": project_name,
            "user_request": user_request,
            "files": [f.model_dump() for f in files],
            "git_diff": git_diff,
            "git": git.model_dump() if has_git else None,
            "git_commit": git.commit,
            "git_branch": git.branch,
            "git_commit_message": git.commit_message,
            "tool_results": tool_results.model_dump() if tool_results else None,
            # result
            "verdict": result.verdict,
            "summary": result.summary,
            "scope": result.scope.model_dump(),
            "findings": [f.model_dump() for f in result.findings],
            "correction_prompt": result.correction_prompt,
            "counts": result.counts.model_dump(),
        }
    )

    return ScanResult(
        scan_id=scan_id,
        report_url=_report_url(scan_id),
        verdict=result.verdict,  # type: ignore[arg-type]
        summary=result.summary,
        scope=result.scope,
        findings=result.findings,
        correction_prompt=result.correction_prompt,
        counts=result.counts,
    )


@router.get("/scans", response_model=ScanPage)
async def list_scans(
    user: dict = Depends(require_user),
    project_name: str | None = None,
    source: Source | None = None,
    verdict: Verdict | None = None,
    since: datetime | None = None,
    q: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
) -> ScanPage:
    """The signed-in user's own scans, newest first. Anonymous scans are never listed."""
    query: dict = {"owner_id": user["user_id"]}
    if project_name:
        query["project_name"] = project_name
    if source:
        query["source"] = source
    if verdict:
        query["verdict"] = verdict
    if since:
        query["created_at"] = {"$gte": _aware(since)}
    if q and q.strip():
        query["user_request"] = {"$regex": re.escape(q.strip()[:200]), "$options": "i"}

    total = await db.scans.count_documents(query)
    docs = (
        await db.scans.find(query, LIST_PROJECTION)
        .sort("created_at", -1)
        .skip((page - 1) * page_size)
        .limit(page_size)
        .to_list(page_size)
    )
    items = [
        ScanListItem(**{**doc, "user_request": doc["user_request"][:120], "created_at": _aware(doc["created_at"])})
        for doc in docs
    ]
    return ScanPage(items=items, total=total, page=page, page_size=page_size)


@router.get("/scans/{scan_id}", response_model=ScanDetail)
async def get_scan(scan_id: str, request: Request) -> ScanDetail:
    doc = await db.scans.find_one({"scan_id": scan_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Scan not found")
    owner_id = doc.get("owner_id")
    is_owner = bool(owner_id) and owner_id == await optional_user_id(request)
    # Owned scans are private unless shared; ownerless (anonymous / older) scans open by link.
    if owner_id and not is_owner and not doc.get("shared"):
        raise HTTPException(404, "Scan not found")
    return ScanDetail(
        **{
            **doc,
            "report_url": _report_url(scan_id),
            "created_at": _aware(doc["created_at"]),
            "file_paths": [f["path"] for f in doc.get("files") or []],
            "is_owner": is_owner,
            "shared": bool(doc.get("shared")),
        }
    )


@router.patch("/scans/{scan_id}/share", response_model=ShareUpdate)
async def set_share(scan_id: str, body: ShareUpdate, user: dict = Depends(require_user)) -> ShareUpdate:
    await _owned_scan(scan_id, user["user_id"])
    await db.scans.update_one({"scan_id": scan_id, "owner_id": user["user_id"]}, {"$set": {"shared": body.shared}})
    return ShareUpdate(shared=body.shared)


@router.delete("/scans/{scan_id}", response_model=DeleteResult)
async def delete_scan(scan_id: str, user: dict = Depends(require_user)) -> DeleteResult:
    await _owned_scan(scan_id, user["user_id"])
    await db.scans.delete_one({"scan_id": scan_id, "owner_id": user["user_id"]})
    return DeleteResult(deleted=True)


@router.get("/stats", response_model=Stats)
async def get_stats() -> Stats:
    pipeline = [
        {
            "$project": {
                "issues": {"$size": {"$ifNull": ["$findings", []]}},
                "hallucinations": {
                    "$size": {
                        "$filter": {
                            "input": {"$ifNull": ["$findings", []]},
                            "cond": {"$eq": ["$$this.category", "hallucination"]},
                        }
                    }
                },
                "out_of_scope": {"$cond": [{"$eq": ["$scope.status", "out_of_scope"]}, 1, 0]},
            }
        },
        {
            "$group": {
                "_id": None,
                "total_scans": {"$sum": 1},
                "total_issues": {"$sum": "$issues"},
                "hallucinations_caught": {"$sum": "$hallucinations"},
                "out_of_scope_caught": {"$sum": "$out_of_scope"},
            }
        },
    ]
    rows = await db.scans.aggregate(pipeline).to_list(1)
    if not rows:
        return Stats(total_scans=0, total_issues=0, hallucinations_caught=0, out_of_scope_caught=0)
    return Stats(**rows[0])
