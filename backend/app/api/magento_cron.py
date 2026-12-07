"""Endpoint called by Vercel Cron to sync Magento order forms."""

from __future__ import annotations

import secrets
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.services import magento_sync

router = APIRouter()


def require_cron_secret(authorization: Optional[str] = Header(default=None)) -> None:
    """Vercel Cron sends ``Authorization: Bearer $CRON_SECRET``."""
    expected = (settings.CRON_SECRET or "").strip()
    if not expected:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Cron is not configured")
    provided = (authorization or "").encode()
    if not secrets.compare_digest(provided, f"Bearer {expected}".encode()):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid cron credentials")


@router.get("/magento/cron")
def magento_cron(dry_run: bool = False, _: None = Depends(require_cron_secret)):
    """``?dry_run=true`` checks API access from this host without writing anything."""
    try:
        summary = magento_sync.dry_run() if dry_run else magento_sync.run_sync()
    except ValueError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    # A non-2xx marks the run as failed in Vercel's cron logs.
    return JSONResponse(summary, status_code=200 if summary["ok"] else 502)
