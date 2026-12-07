"""Scheduled Magento sync for serverless (Vercel Cron), with catch-up.

Each form remembers when it was last synced successfully. The next run asks for
submissions from the day before that, so an outage is recovered automatically.
MAGENTO_IMPORT_AFTER is the oldest date ever imported; changing it restarts
every form from the new date. Duplicates are dropped by result_id.
"""

from __future__ import annotations

import logging
import time
from datetime import date, datetime, time as day_time, timedelta, timezone
from typing import Any, Optional
from urllib.parse import urlsplit

from sqlalchemy import Column, Date, DateTime, Integer, MetaData, Table, select, text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import SessionLocal
from app.models.order import Order
from app.services import magento_orders

logger = logging.getLogger("uvicorn.error")

# Pro functions stop at 300s by default. Do not start another form after this.
TIME_BUDGET_SECONDS = 240

poll_state = Table(
    "magento_poll_state",
    MetaData(),
    Column("form_id", Integer, primary_key=True, autoincrement=False),
    Column("import_after", Date, nullable=False),
    Column("last_success_at", DateTime(timezone=True), nullable=False),
)


def parse_import_after(raw: str) -> date:
    """MAGENTO_IMPORT_AFTER as YYYY-MM-DD. Required so nothing imports by accident."""
    try:
        return date.fromisoformat((raw or "").strip())
    except ValueError:
        raise ValueError("MAGENTO_IMPORT_AFTER must be set as YYYY-MM-DD") from None


def window_start(import_after: date, last_success_at: Optional[datetime]) -> date:
    """First day to request. The API filters whole days, so overlap by one day."""
    if last_success_at is None:
        return import_after
    return max(import_after, last_success_at.date() - timedelta(days=1))


def _ensure_state_table(db: Session) -> None:
    connection = db.connection()
    poll_state.create(connection, checkfirst=True)
    if connection.dialect.name == "postgresql":
        db.execute(text("ALTER TABLE magento_poll_state ENABLE ROW LEVEL SECURITY"))
    db.commit()


def _load_watermarks(import_after: date) -> dict[int, datetime]:
    db = SessionLocal()
    try:
        _ensure_state_table(db)
        rows = db.execute(select(poll_state)).all()
        # A different MAGENTO_IMPORT_AFTER makes the stored watermark stale.
        return {r.form_id: r.last_success_at for r in rows if r.import_after == import_after}
    finally:
        db.close()


def _store_results(
    form_id: int,
    results: list[dict[str, Any]],
    import_after: date,
    fetched_at: datetime,
) -> dict[str, int]:
    """Insert new submissions, then advance this form's watermark."""
    # ingest_magento_result keeps rows strictly after the cutoff.
    cutoff = datetime.combine(import_after, day_time.min, timezone.utc) - timedelta(seconds=1)
    counts: dict[str, int] = {}
    db = SessionLocal()
    try:
        candidates = [str(r.get("result_id") or "").strip() for r in results]
        known: set[str] = set()
        if candidates:
            known = {
                row[0]
                for row in db.query(Order.magento_result_id)
                .filter(Order.magento_result_id.in_(candidates))
                .all()
            }
        for result in results:
            outcome = magento_orders.ingest_magento_result(
                db, form_id, result, cutoff=cutoff, known_result_ids=known
            )
            counts[outcome.status] = counts.get(outcome.status, 0) + 1
            if outcome.status == "created" and outcome.result_id:
                known.add(outcome.result_id)

        db.execute(poll_state.delete().where(poll_state.c.form_id == form_id))
        db.execute(
            poll_state.insert().values(
                form_id=form_id, import_after=import_after, last_success_at=fetched_at
            )
        )
        db.commit()
    finally:
        db.close()
    return counts


def _source_host() -> str:
    return urlsplit(settings.WF_BASE).hostname or ""


def dry_run(days: int = 7) -> dict[str, Any]:
    """Fetch recent submissions and report counts. Never touches the database."""
    start = datetime.now(timezone.utc).date() - timedelta(days=days)
    forms: dict[str, Any] = {}
    ok = True
    for form_id in magento_orders.configured_poll_form_ids():
        try:
            results = magento_orders.fetch_form_results(form_id, timeout=60, since=start)
            forms[str(form_id)] = {"fetched": len(results)}
        except Exception as exc:
            ok = False
            forms[str(form_id)] = {"error": str(exc)[:160]}
            # An auth or firewall failure would repeat on every form.
            break
    return {"ok": ok, "dry_run": True, "source": _source_host(), "from": start.isoformat(), "forms": forms}


def run_sync() -> dict[str, Any]:
    """One cron tick over every configured form."""
    import_after = parse_import_after(settings.MAGENTO_IMPORT_AFTER)
    started = time.monotonic()
    watermarks = _load_watermarks(import_after)
    # Never-synced and longest-waiting forms first, so deferred forms catch up.
    form_ids = sorted(
        magento_orders.configured_poll_form_ids(),
        key=lambda f: (f in watermarks, watermarks.get(f) or datetime.min),
    )
    forms: dict[str, Any] = {}
    deferred: list[int] = []
    created = 0
    ok = True
    for form_id in form_ids:
        if time.monotonic() - started > TIME_BUDGET_SECONDS:
            deferred.append(form_id)
            continue
        since = window_start(import_after, watermarks.get(form_id))
        fetched_at = datetime.now(timezone.utc)
        try:
            results = magento_orders.fetch_form_results(form_id, timeout=60, since=since)
            counts = _store_results(form_id, results, import_after, fetched_at)
        except Exception as exc:
            ok = False
            logger.exception("Magento sync failed for form %s", form_id)
            forms[str(form_id)] = {"from": since.isoformat(), "error": type(exc).__name__}
            continue
        created += counts.get("created", 0)
        forms[str(form_id)] = {"from": since.isoformat(), "fetched": len(results), **counts}

    if created:
        from app.services.form_chip_cache import invalidate_order_read_caches

        invalidate_order_read_caches()
    summary = {
        "ok": ok,
        "source": _source_host(),
        "import_after": import_after.isoformat(),
        "created": created,
        "deferred": deferred,
        "forms": forms,
    }
    logger.info("Magento cron sync: %s", summary)
    return summary
