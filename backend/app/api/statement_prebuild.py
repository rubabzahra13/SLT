"""Cron + assemble endpoints for Storage-backed statement files."""
from __future__ import annotations

from datetime import date
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.auth import require_full_access
from app.core.config import settings
from app.core.database import get_db
from app.models.producer import Producer
from app.models.user import User
from app.services import statement_storage as storage
from app.services.statement_prebuild import (
    assemble_bundle,
    assemble_producer_period,
    run_month_start_prebuild,
    run_nightly_stale_rebuild,
    run_storage_retention,
)

router = APIRouter()


def _require_cron_secret(authorization: Optional[str] = Header(None), x_cron_secret: Optional[str] = Header(None)) -> None:
    expected = (
        settings.STATEMENT_CRON_SECRET or settings.CRON_SECRET or ""
    ).strip()
    if not expected:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "STATEMENT_CRON_SECRET (or CRON_SECRET) is not configured on the server.",
        )
    provided = (x_cron_secret or "").strip()
    if not provided and authorization:
        provided = authorization.replace("Bearer ", "").strip()
    if provided != expected:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid cron secret.")


class AssembleRange(BaseModel):
    start: date
    end: date


class AssembleRequest(BaseModel):
    kind: Literal["payroll"] = "payroll"
    producers: List[str] = Field(min_length=1, max_length=100)
    start: date
    end: date
    """Optional exact ranges (2-week mode with a gap). When set, gap days are excluded."""
    ranges: Optional[List[AssembleRange]] = None
    bundle: bool = False


def _storage_http(exc: Exception) -> HTTPException:
    if isinstance(exc, storage.StorageNotConfigured):
        return HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, storage.NOT_CONFIGURED_DETAIL
        )
    if isinstance(exc, storage.StorageFullError):
        return HTTPException(
            status.HTTP_507_INSUFFICIENT_STORAGE, storage.FULL_DETAIL
        )
    return HTTPException(status.HTTP_502_BAD_GATEWAY, storage.UPSTREAM_DETAIL)


def _run_month_start(db: Session):
    if not storage.is_configured():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, storage.NOT_CONFIGURED_DETAIL
        )
    try:
        return {"ok": True, **run_month_start_prebuild(db)}
    except (
        storage.StorageFullError,
        storage.StorageUpstreamError,
        storage.StorageNotConfigured,
    ) as exc:
        raise _storage_http(exc) from exc


def _run_nightly(db: Session):
    if not storage.is_configured():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, storage.NOT_CONFIGURED_DETAIL
        )
    try:
        return {"ok": True, **run_nightly_stale_rebuild(db)}
    except (
        storage.StorageFullError,
        storage.StorageUpstreamError,
        storage.StorageNotConfigured,
    ) as exc:
        raise _storage_http(exc) from exc


def _run_retention(db: Session):
    if not storage.is_configured():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, storage.NOT_CONFIGURED_DETAIL
        )
    try:
        return {"ok": True, **run_storage_retention(db)}
    except (
        storage.StorageFullError,
        storage.StorageUpstreamError,
        storage.StorageNotConfigured,
    ) as exc:
        raise _storage_http(exc) from exc


@router.api_route("/statement-prebuild/month-start", methods=["GET", "POST"])
def cron_month_start(
    db: Session = Depends(get_db),
    _: None = Depends(_require_cron_secret),
):
    """Build finished months for the year so far (idempotent). Vercel Cron uses GET."""
    return _run_month_start(db)


@router.api_route("/statement-prebuild/nightly", methods=["GET", "POST"])
def cron_nightly(
    db: Session = Depends(get_db),
    _: None = Depends(_require_cron_secret),
):
    """Rebuild months marked stale or touched in the change log. Vercel Cron uses GET."""
    return _run_nightly(db)


@router.api_route("/statement-prebuild/retention", methods=["GET", "POST"])
def cron_retention(
    db: Session = Depends(get_db),
    _: None = Depends(_require_cron_secret),
):
    """Drop old month cache + assemble zips so the bucket cannot grow forever."""
    return _run_retention(db)


@router.post("/statement-files/assemble")
def assemble_statements(
    payload: AssembleRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_full_access),
):
    """Rebuild stale months if needed, zip the period, return signed link(s).

    Heavy work stays off the browser. Returns only after the Storage object exists.
    """
    if payload.end < payload.start:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "end must be on or after start.")
    if not storage.is_configured():
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            storage.NOT_CONFIGURED_DETAIL,
        )

    wanted = [name.strip() for name in payload.producers if name and name.strip()]
    if not wanted:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No producers requested.")

    producers: list[Producer] = []
    missing: list[str] = []
    for name in wanted:
        upper = name.upper()
        found = (
            db.query(Producer)
            .filter(
                or_(
                    func.upper(Producer.name) == upper,
                    func.upper(func.coalesce(Producer.initials, "")) == upper,
                )
            )
            .first()
        )
        if found:
            producers.append(found)
        else:
            missing.append(name)

    if not producers:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            f"No matching producers: {', '.join(missing)}",
        )

    range_tuples = None
    if payload.ranges:
        range_tuples = [(r.start, r.end) for r in payload.ranges if r.start <= r.end]
        if not range_tuples:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "No valid ranges provided.")

    try:
        if payload.bundle or len(producers) > 1:
            result = assemble_bundle(
                db,
                producers,
                payload.start,
                payload.end,
                kind=payload.kind,
                ranges=range_tuples,
            )
        else:
            item = assemble_producer_period(
                db,
                producers[0],
                payload.start,
                payload.end,
                kind=payload.kind,
                ranges=range_tuples,
            )
            result = {"items": [item], "bundle": item}
    except (
        storage.StorageNotConfigured,
        storage.StorageFullError,
        storage.StorageUpstreamError,
    ) as exc:
        raise _storage_http(exc) from exc

    return {
        "ok": True,
        "missing_producers": missing,
        "items": result["items"],
        "bundle": result.get("bundle"),
    }
