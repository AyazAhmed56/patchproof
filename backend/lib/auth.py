"""Who is calling: VS Code key (X-PatchProof-Key), Clerk browser session, or anonymous."""

import hashlib
from datetime import datetime, timezone

from fastapi import HTTPException, Request
from pymongo import ReturnDocument
from starlette.concurrency import run_in_threadpool

from clerk_auth import require_user
from lib.db import db

API_KEY_PREFIX = "pp_"


def hash_api_key(key: str) -> str:
    # Keys are 32 random bytes, so a fast hash is enough; only the hash is ever stored.
    return hashlib.sha256(key.encode()).hexdigest()


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


async def user_id_from_api_key(raw: str | None) -> str | None:
    """The key's owner (and stamp its last-used time), or None for a missing/invalid key."""
    key = (raw or "").strip()
    if not key.startswith(API_KEY_PREFIX):
        return None
    doc = await db.api_keys.find_one_and_update(
        {"key_hash": hash_api_key(key)},
        {"$set": {"last_used_at": datetime.now(timezone.utc)}},
        projection={"_id": 0, "user_id": 1},
        return_document=ReturnDocument.AFTER,
    )
    return doc["user_id"] if doc else None


async def optional_user_id(request: Request) -> str | None:
    """The signed-in Clerk user, or None when signed out / session invalid / auth not configured."""
    try:
        user = await run_in_threadpool(require_user, request)
    except HTTPException:
        return None
    return user["user_id"]
