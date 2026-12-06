"""PatchProof scan endpoints: POST /api/scan, GET /api/scans, GET /api/scans/{scan_id}, GET /api/stats."""

import os
import secrets
import string
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException

from lib.db import db
from lib.scan_engine import run_engine
from models.scan import FileInput, ScanDetail, ScanListItem, ScanRequest, ScanResult, Stats

router = APIRouter()

MAX_FILES = 10
MAX_FILE_CHARS = 50_000
MAX_DIFF_CHARS = 30_000
SCAN_ID_ALPHABET = string.ascii_lowercase + string.digits
SCAN_ID_LENGTH = 10


def _new_scan_id() -> str:
    return "".join(secrets.choice(SCAN_ID_ALPHABET) for _ in range(SCAN_ID_LENGTH))


def _report_url(scan_id: str) -> str:
    base = os.environ.get("PUBLIC_APP_URL", "").strip().rstrip("/")
    return f"{base}/report/{scan_id}"  # empty base -> relative "/report/<scan_id>"


def _aware(dt: datetime) -> datetime:
    """Motor returns naive UTC datetimes; tag them so they serialise with an offset."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


@router.post("/scan", response_model=ScanResult)
async def create_scan(req: ScanRequest) -> ScanResult:
    user_request = (req.user_request or "").strip()
    if not user_request:
        raise HTTPException(400, "user_request is required: describe what you asked your AI coding assistant to do.")
    if not req.files:
        raise HTTPException(400, "files is required: send at least one {path, content} item.")
    if len(req.files) > MAX_FILES:
        raise HTTPException(400, f"Too many files: send at most {MAX_FILES} (got {len(req.files)}).")

    files = [FileInput(path=f.path, content=f.content[:MAX_FILE_CHARS]) for f in req.files]
    git_diff = (req.git_diff or "")[:MAX_DIFF_CHARS] or None
    project_name = (req.project_name or "").strip() or "playground"

    result = await run_engine(user_request, files, git_diff, req.tool_results)

    scan_id = _new_scan_id()
    await db.scans.insert_one(
        {
            "scan_id": scan_id,
            "created_at": datetime.now(timezone.utc),
            # request
            "source": req.source,
            "project_name": project_name,
            "user_request": user_request,
            "files": [f.model_dump() for f in files],
            "git_diff": git_diff,
            "tool_results": req.tool_results.model_dump() if req.tool_results else None,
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


@router.get("/scans", response_model=list[ScanListItem])
async def list_scans(project_name: str | None = None) -> list[ScanListItem]:
    query = {"project_name": project_name} if project_name else {}
    projection = {"_id": 0, "scan_id": 1, "project_name": 1, "source": 1, "verdict": 1, "counts": 1, "user_request": 1, "created_at": 1}
    docs = await db.scans.find(query, projection).sort("created_at", -1).limit(50).to_list(50)
    return [
        ScanListItem(**{**doc, "user_request": doc["user_request"][:120], "created_at": _aware(doc["created_at"])})
        for doc in docs
    ]


@router.get("/scans/{scan_id}", response_model=ScanDetail)
async def get_scan(scan_id: str) -> ScanDetail:
    doc = await db.scans.find_one({"scan_id": scan_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Scan not found")
    return ScanDetail(
        **{
            **doc,
            "report_url": _report_url(scan_id),
            "created_at": _aware(doc["created_at"]),
            "file_paths": [f["path"] for f in doc.get("files") or []],
        }
    )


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
