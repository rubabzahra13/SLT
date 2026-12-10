"""Who was emailed a payroll statement, and when."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Iterable, Optional

from sqlalchemy.orm import Session

from app.models.statement_send import StatementSend


def producer_key(name: str) -> str:
    """Mirrors normalizeStatementProducerKey in the frontend."""
    return " ".join(name.split()).upper()[:120]


def record_send(
    db: Session,
    *,
    producer: str,
    row_ids: Iterable[str],
    sent_at: datetime,
    sent_by: Optional[str] = None,
) -> None:
    ids = sorted({str(i).strip() for i in row_ids if str(i).strip()})
    key = producer_key(producer)
    if not key or not ids:
        return
    db.add(StatementSend(producer_key=key, row_ids=ids, sent_at=sent_at, sent_by=sent_by))
    db.commit()


def first_sent_times(db: Session) -> dict[str, dict[str, str]]:
    """producer_key → row id → when that row was first emailed (ISO, UTC)."""
    out: dict[str, dict[str, str]] = {}
    for send in db.query(StatementSend).order_by(StatementSend.sent_at):
        when = send.sent_at
        if when.tzinfo is None:  # SQLite drops the zone; values are UTC.
            when = when.replace(tzinfo=timezone.utc)
        times = out.setdefault(send.producer_key, {})
        for row_id in send.row_ids or []:
            times.setdefault(row_id, when.astimezone(timezone.utc).isoformat())
    return out
