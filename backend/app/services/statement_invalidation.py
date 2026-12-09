"""Mark statement months stale when payroll data changes.

Best-effort and lean: one small insert + one flag update. Never fails the
caller’s mutation if metadata is temporarily unavailable.
"""
from __future__ import annotations

import logging
import re
from datetime import date, datetime
from typing import Optional
from uuid import UUID

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.producer import Producer
from app.models.statement_file import StatementChangeLog, StatementMonthFile

logger = logging.getLogger(__name__)

KIND_PAYROLL = "payroll"


def _slot_from_when(when: Optional[datetime | date | str]) -> Optional[tuple[int, int]]:
    if when is None:
        return None
    if isinstance(when, datetime):
        return when.year, when.month
    if isinstance(when, date):
        return when.year, when.month
    text = str(when).strip()
    match = re.match(r"^(\d{4})-(\d{2})", text)
    if not match:
        return None
    return int(match.group(1)), int(match.group(2))


def resolve_producer(
    db: Session,
    *,
    producer_id: Optional[UUID | str] = None,
    producer_key: Optional[str] = None,
) -> Optional[Producer]:
    if producer_id:
        try:
            pid = producer_id if isinstance(producer_id, UUID) else UUID(str(producer_id))
        except ValueError:
            pid = None
        if pid:
            found = db.query(Producer).filter(Producer.id == pid).first()
            if found:
                return found
    key = (producer_key or "").strip()
    if not key:
        return None
    upper = key.upper()
    return (
        db.query(Producer)
        .filter(
            or_(
                func.upper(Producer.name) == upper,
                func.upper(func.coalesce(Producer.initials, "")) == upper,
            )
        )
        .first()
    )


def mark_statement_month_stale(
    db: Session,
    *,
    entry_id: str,
    action: str,
    when: Optional[datetime | date | str],
    producer_id: Optional[UUID | str] = None,
    producer_key: Optional[str] = None,
    kind: str = KIND_PAYROLL,
) -> None:
    """Record a touch and flag the month file stale. Safe to call inside a txn."""
    try:
        slot = _slot_from_when(when) or _slot_from_when(datetime.utcnow())
        if not slot:
            return
        year, month = slot
        producer = resolve_producer(db, producer_id=producer_id, producer_key=producer_key)
        key = (
            (producer.name if producer else None)
            or (producer_key or "").strip()
            or "unknown"
        )[:120]
        pid = producer.id if producer else None

        db.add(
            StatementChangeLog(
                kind=kind,
                producer_id=pid,
                producer_key=key,
                year=year,
                month=month,
                entry_id=str(entry_id)[:64],
                action=(action or "update")[:32],
            )
        )
        if pid:
            (
                db.query(StatementMonthFile)
                .filter(
                    StatementMonthFile.kind == kind,
                    StatementMonthFile.producer_id == pid,
                    StatementMonthFile.year == year,
                    StatementMonthFile.month == month,
                )
                .update({StatementMonthFile.is_stale: True}, synchronize_session=False)
            )
    except Exception as exc:  # pragma: no cover - never break payroll writes
        logger.warning("statement invalidation skipped: %s", exc)
