"""Scan rate limit: 20 per minute and 300 per day, per user (or per IP when anonymous)."""

from datetime import datetime, timedelta, timezone

from fastapi import HTTPException

from lib.db import db

PER_MINUTE = 20
PER_DAY = 300


async def check_scan_rate(key: str) -> None:
    """Raise 429 if `key` is over a limit; otherwise record this scan attempt.

    Events live in `scan_rate`, which a TTL index empties after a day.
    """
    now = datetime.now(timezone.utc)
    last_minute = await db.scan_rate.count_documents({"key": key, "at": {"$gte": now - timedelta(minutes=1)}})
    if last_minute >= PER_MINUTE:
        raise HTTPException(429, f"Too many scans: the limit is {PER_MINUTE} per minute. Please wait a minute and try again.")
    last_day = await db.scan_rate.count_documents({"key": key, "at": {"$gte": now - timedelta(days=1)}})
    if last_day >= PER_DAY:
        raise HTTPException(429, f"Daily scan limit reached ({PER_DAY} per day). Please try again tomorrow.")
    await db.scan_rate.insert_one({"key": key, "at": now})
