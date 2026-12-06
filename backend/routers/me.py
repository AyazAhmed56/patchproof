"""Signed-in user endpoints: /api/me (profile, delete account), /api/me/key, /api/me/stats."""

import logging
import os
import secrets
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import requests
from fastapi import APIRouter, Depends, HTTPException
from starlette.concurrency import run_in_threadpool

from clerk_auth import require_user
from lib.auth import API_KEY_PREFIX, hash_api_key
from lib.db import db
from models.account import ActivityDay, ApiKeyInfo, MeProfile, MeStats, NameUpdate, NewApiKey, ProjectSummary
from models.scan import DeleteResult

logger = logging.getLogger(__name__)
router = APIRouter()

ACTIVITY_DAYS = 14
MAX_NAME_LENGTH = 80


def _aware(dt: datetime | None) -> datetime | None:
    return dt.replace(tzinfo=timezone.utc) if dt is not None and dt.tzinfo is None else dt


# ---------- profile ----------

@router.get("/me", response_model=MeProfile)
async def get_me(user: dict = Depends(require_user)) -> MeProfile:
    doc = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0}) or {}
    return MeProfile(user_id=user["user_id"], name=doc.get("name"))


@router.patch("/me", response_model=MeProfile)
async def update_me(body: NameUpdate, user: dict = Depends(require_user)) -> MeProfile:
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Name can't be empty.")
    if len(name) > MAX_NAME_LENGTH:
        raise HTTPException(400, f"Name must be {MAX_NAME_LENGTH} characters or fewer.")
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"name": name}}, upsert=True)
    return MeProfile(user_id=user["user_id"], name=name)


def _delete_clerk_user(user_id: str) -> None:
    resp = requests.delete(
        f"https://api.clerk.com/v1/users/{user_id}",
        headers={"Authorization": f"Bearer {os.environ.get('CLERK_SECRET_KEY', '')}", "User-Agent": "patchproof"},
        timeout=10,
    )
    if resp.status_code not in (200, 404):
        resp.raise_for_status()


@router.delete("/me", response_model=DeleteResult)
async def delete_me(user: dict = Depends(require_user)) -> DeleteResult:
    uid = user["user_id"]
    await db.scans.delete_many({"owner_id": uid})
    await db.api_keys.delete_many({"user_id": uid})
    await db.users.delete_many({"user_id": uid})
    try:
        await run_in_threadpool(_delete_clerk_user, uid)
    except Exception as exc:
        logger.warning("Deleting sign-in account %s failed: %s", uid, type(exc).__name__)
        raise HTTPException(502, "Your scans and keys were deleted, but your sign-in account couldn't be removed. Please try again.")
    return DeleteResult(deleted=True)


# ---------- VS Code key ----------

@router.get("/me/key", response_model=ApiKeyInfo)
async def get_key(user: dict = Depends(require_user)) -> ApiKeyInfo:
    doc = await db.api_keys.find_one({"user_id": user["user_id"]}, {"_id": 0, "created_at": 1, "last_used_at": 1})
    if not doc:
        return ApiKeyInfo(has_key=False)
    return ApiKeyInfo(has_key=True, created_at=_aware(doc.get("created_at")), last_used_at=_aware(doc.get("last_used_at")))


@router.post("/me/key", response_model=NewApiKey)
async def generate_key(user: dict = Depends(require_user)) -> NewApiKey:
    """Create the user's key, replacing (and so invalidating) any previous one."""
    key = API_KEY_PREFIX + secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    await db.api_keys.update_one(
        {"user_id": user["user_id"]},
        {"$set": {"key_hash": hash_api_key(key), "created_at": now, "last_used_at": None}},
        upsert=True,
    )
    return NewApiKey(key=key, created_at=now)


# ---------- personal stats ----------

@router.get("/me/stats", response_model=MeStats)
async def my_stats(tz: str = "UTC", user: dict = Depends(require_user)) -> MeStats:
    try:
        zone = ZoneInfo(tz)
    except Exception:
        tz, zone = "UTC", ZoneInfo("UTC")
    match = {"owner_id": user["user_id"]}

    totals_rows = await db.scans.aggregate(
        [
            {"$match": match},
            {
                "$group": {
                    "_id": None,
                    "total_scans": {"$sum": 1},
                    "total_issues": {"$sum": {"$size": {"$ifNull": ["$findings", []]}}},
                    "hallucinations_caught": {
                        "$sum": {
                            "$size": {
                                "$filter": {
                                    "input": {"$ifNull": ["$findings", []]},
                                    "cond": {"$eq": ["$$this.category", "hallucination"]},
                                }
                            }
                        }
                    },
                    "out_of_scope_caught": {"$sum": {"$cond": [{"$eq": ["$scope.status", "out_of_scope"]}, 1, 0]}},
                    "safe": {"$sum": {"$cond": [{"$eq": ["$verdict", "safe"]}, 1, 0]}},
                    "last_scan_at": {"$max": "$created_at"},
                }
            },
        ]
    ).to_list(1)
    totals = totals_rows[0] if totals_rows else {}
    total_scans = totals.get("total_scans", 0)

    # Scans per local day for the last 14 days, split by verdict.
    today = datetime.now(zone).date()
    first_day = today - timedelta(days=ACTIVITY_DAYS - 1)
    since = datetime.combine(first_day, time.min, tzinfo=zone).astimezone(timezone.utc)
    days = {(first_day + timedelta(days=i)).isoformat(): ActivityDay(date=(first_day + timedelta(days=i)).isoformat()) for i in range(ACTIVITY_DAYS)}
    activity_rows = await db.scans.aggregate(
        [
            {"$match": {**match, "created_at": {"$gte": since}}},
            {
                "$group": {
                    "_id": {
                        "day": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at", "timezone": tz}},
                        "verdict": "$verdict",
                    },
                    "n": {"$sum": 1},
                }
            },
        ]
    ).to_list(ACTIVITY_DAYS * 3)
    for row in activity_rows:
        day = days.get(row["_id"]["day"])
        if day is not None and row["_id"]["verdict"] in ("safe", "needs_review", "unsafe"):
            setattr(day, row["_id"]["verdict"], row["n"])

    project_rows = await db.scans.aggregate(
        [
            {"$match": match},
            {"$sort": {"created_at": -1}},
            {
                "$group": {
                    "_id": "$project_name",
                    "scan_count": {"$sum": 1},
                    "latest_verdict": {"$first": "$verdict"},
                    "last_scan_at": {"$first": "$created_at"},
                }
            },
            {"$sort": {"last_scan_at": -1}},
            {"$limit": 100},
        ]
    ).to_list(100)

    return MeStats(
        total_scans=total_scans,
        total_issues=totals.get("total_issues", 0),
        hallucinations_caught=totals.get("hallucinations_caught", 0),
        out_of_scope_caught=totals.get("out_of_scope_caught", 0),
        safe_rate=round(100 * totals.get("safe", 0) / total_scans) if total_scans else 0,
        last_scan_at=_aware(totals.get("last_scan_at")),
        activity=list(days.values()),
        projects=[
            ProjectSummary(
                project_name=row["_id"] or "playground",
                scan_count=row["scan_count"],
                latest_verdict=row["latest_verdict"],
                last_scan_at=_aware(row["last_scan_at"]),
            )
            for row in project_rows
        ],
    )
