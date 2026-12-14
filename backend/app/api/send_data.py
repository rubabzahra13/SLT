"""Send Statements / Send Schedule data, one producer at a time.

The send pages list producers from a cheap summary, then load a producer's
rows only when they are opened, downloaded or sent. Nothing loads the whole
board at once, so there is no row cap to hit.
"""
from __future__ import annotations

import re
import uuid
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import and_, exists, func, or_
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.api.mtd import (
    _mtd_archive_filter,
    _mtd_load_options,
    _mtd_payroll_unpaid_filter,
    _serialize_mtd,
)
from app.api.mtd_board import _board_timestamp
from app.api.orders import _serialize_order
from app.api.orders_board import _assigned_expr, _flagged_expr
from app.core.database import get_db
from app.lib.pagination import page_token_query, paginate_keyset_by_created
from app.lib.producer_assignment import (
    is_first_available_request,
    resolve_producer_by_assignment_key,
)
from app.models.mtd_record import MTDRecord
from app.models.order import Order
from app.models.producer import Producer
from app.models.user import User

router = APIRouter()

Kind = Literal["payroll", "schedule"]
RowsKind = Literal["payroll", "schedule", "schedule_orders"]
RAW_PREFIX = "raw:"
ROWS_PAGE_SIZE = 300

_ISO = re.compile(r"^(\d{4}-\d{2}-\d{2})")


def _day(value: Any) -> date | None:
    """A calendar day from a timestamp or stored date text; None when unreadable."""
    if value is None:
        return None
    if hasattr(value, "date") and callable(value.date):
        return value.date()
    match = _ISO.match(str(value).strip())
    if not match:
        return None
    try:
        return date.fromisoformat(match.group(1))
    except ValueError:
        return None


def _parse_ranges(raw: str | None) -> list[tuple[date, date]]:
    ranges = []
    for part in (raw or "").split(","):
        if not part.strip():
            continue
        try:
            start, end = part.split("_")
            ranges.append((date.fromisoformat(start), date.fromisoformat(end)))
        except ValueError as exc:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "ranges must look like 2026-01-01_2026-12-31,…",
            ) from exc
    return ranges


def _overlaps(start: date | None, end: date | None, ranges) -> bool:
    if not ranges:
        return True
    if start is None and end is None:
        # Unreadable dates: keep the producer listed; the page filters exactly.
        return True
    start = start or end
    end = end or start
    # A day of slack each side: the page reads dates in the viewer's timezone.
    slack = timedelta(days=1)
    return any(start - slack <= r_end and end + slack >= r_start for r_start, r_end in ranges)


def _open_mtd_filter():
    return and_(
        MTDRecord.in_mtd.is_(True),
        or_(MTDRecord.in_payroll.is_(False), MTDRecord.in_payroll.is_(None)),
        MTDRecord.status != "completed",
        MTDRecord.completed_at.is_(None),
        MTDRecord.paid_at.is_(None),
    )


def _payroll_send_filter(include_paid: bool, paid_since: date | None):
    """Unpaid payroll mixes; with include_paid, also ones already marked paid.

    paid_since bounds the paid side by completed date, so years of Archive are
    not read for a this-year statement. The two sides never overlap.
    """
    unpaid = and_(*_mtd_payroll_unpaid_filter())
    if not include_paid:
        return unpaid
    paid = [_mtd_archive_filter()]
    if paid_since is not None:
        start = datetime.combine(paid_since - timedelta(days=1), time.min, timezone.utc)
        paid.append(
            or_(MTDRecord.completed_at.is_(None), MTDRecord.completed_at >= start)
        )
    return or_(unpaid, and_(*paid))


def _not_blank(column):
    return func.trim(func.coalesce(column, "")) != ""


def _assigned_orders_without_mtd(query):
    """Orders assigned and dated on the Orders tab that never reached MTD."""
    return query.filter(
        _assigned_expr(),
        # NULL-safe: a plain NOT would also drop orders never flagged.
        or_(Order.affiliate_flag_status.is_(None), ~_flagged_expr()),
        or_(Order.status.is_(None), Order.status != "completed"),
        _not_blank(Order.mix_start_date),
        _not_blank(Order.mix_end_date),
        ~exists().where(MTDRecord.order_id == Order.id),
    )


def _search_filter(search: str | None):
    """Same match as the Payroll board search box; None when there is no term."""
    term = (search or "").strip()
    if not term:
        return None
    like = f"%{term}%"
    return or_(
        Order.school_gym_name.ilike(like),
        Order.team_name.ilike(like),
        Order.coach_name.ilike(like),
        Order.contact_name.ilike(like),
        MTDRecord.invoice.ilike(like),
        MTDRecord.section.ilike(like),
    )


def _producer_filter(db: Session, key: str):
    """Rows of one producer: their id, or exact initials / name on older rows."""
    if key.startswith(RAW_PREFIX):
        raw = key[len(RAW_PREFIX):].strip().upper()
        if not raw:
            # Unassigned rows.
            return and_(
                Order.assigned_producer_id.is_(None),
                func.trim(func.coalesce(Order.assigned_producer, "")) == "",
            )
        return and_(
            Order.assigned_producer_id.is_(None),
            func.upper(func.trim(Order.assigned_producer)) == raw,
        )
    try:
        producer = db.get(Producer, uuid.UUID(key))
    except ValueError:
        producer = None
    if producer is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Producer not found.")
    texts = [
        t.strip().upper()
        for t in (producer.initials, producer.name)
        if t and t.strip()
    ]
    return or_(
        Order.assigned_producer_id == producer.id,
        and_(
            Order.assigned_producer_id.is_(None),
            func.upper(func.trim(Order.assigned_producer)).in_(texts),
        ),
    )


class SendProducer(BaseModel):
    key: str
    name: str
    count: int


class SendProducersResponse(BaseModel):
    producers: list[SendProducer]
    total: int


@router.get("/send/producers", response_model=SendProducersResponse)
def send_producers(
    kind: Kind,
    ranges: str | None = None,
    search: str | None = None,
    include_unassigned: bool = False,
    include_paid: bool = False,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Producers with rows in the period and roughly how many (a light read)."""
    periods = _parse_ranges(ranges)
    rows: list[tuple] = []
    if kind == "payroll":
        since = min((start for start, _end in periods), default=None)
        wanted = [_payroll_send_filter(include_paid, since)]
        matches = _search_filter(search)
        if matches is not None:
            wanted.append(matches)
        for pid, text, completed, start, end in (
            db.query(
                Order.assigned_producer_id,
                Order.assigned_producer,
                MTDRecord.completed_at,
                Order.mix_start_date,
                Order.mix_end_date,
            )
            .select_from(MTDRecord)
            .join(Order, MTDRecord.order_id == Order.id)
            .filter(*wanted)
        ):
            day_start = _day(completed) or _day(start)
            day_end = _day(completed) or _day(end) or _day(start)
            rows.append((pid, text, day_start, day_end))
    else:
        mtd = (
            db.query(
                Order.assigned_producer_id,
                Order.assigned_producer,
                Order.mix_start_date,
                Order.mix_end_date,
            )
            .select_from(MTDRecord)
            .join(Order, MTDRecord.order_id == Order.id)
            .filter(_open_mtd_filter())
        )
        orders = _assigned_orders_without_mtd(
            db.query(
                Order.assigned_producer_id,
                Order.assigned_producer,
                Order.mix_start_date,
                Order.mix_end_date,
            )
        )
        for pid, text, start, end in [*mtd, *orders]:
            rows.append((pid, text, _day(start), _day(end) or _day(start)))

    names = {str(p.id): p.name for p in db.query(Producer.id, Producer.name)}
    counts: dict[str, int] = {}
    labels: dict[str, str] = {}
    resolved_text: dict[str, str | None] = {}
    for pid, text, start, end in rows:
        if not _overlaps(start, end, periods):
            continue
        if pid is not None and str(pid) in names:
            key = str(pid)
            labels[key] = names[key]
        else:
            raw = (text or "").strip()
            if not raw and include_unassigned:
                # The Payroll board lists unassigned mixes in their own card.
                labels[RAW_PREFIX] = "Unassigned"
                counts[RAW_PREFIX] = counts.get(RAW_PREFIX, 0) + 1
                continue
            if is_first_available_request(raw):
                continue
            upper = raw.upper()
            if upper not in resolved_text:
                found = resolve_producer_by_assignment_key(db, raw)
                resolved_text[upper] = str(found.id) if found else None
            key = resolved_text[upper] or f"{RAW_PREFIX}{upper}"
            labels[key] = names.get(key, raw) or "Unassigned"
        counts[key] = counts.get(key, 0) + 1

    out = [
        SendProducer(key=key, name=labels[key], count=count)
        for key, count in counts.items()
    ]
    out.sort(key=lambda p: p.name.upper())
    return SendProducersResponse(producers=out, total=sum(counts.values()))


class SendRowsResponse(BaseModel):
    mtd: list[Any]
    orders: list[Any]
    next_page_token: str | None = None


@router.get("/send/rows", response_model=SendRowsResponse)
def send_rows(
    kind: RowsKind,
    producer: str,
    page_size: int = Query(ROWS_PAGE_SIZE, ge=1, le=500),
    page_token: str | None = Depends(page_token_query),
    search: str | None = None,
    include_paid: bool = False,
    paid_since: date | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """One page of a producer's rows, with the orders they need, in one call.

    payroll: unpaid payroll mixes (and paid ones with include_paid).
    schedule: open MTD mixes.
    schedule_orders: assigned Orders-tab mixes that have no MTD row yet.
    """
    who = _producer_filter(db, producer)
    if kind == "schedule_orders":
        query = _assigned_orders_without_mtd(db.query(Order)).filter(who)
        page, next_token = paginate_keyset_by_created(
            query, model=Order, page_size=page_size, page_token=page_token
        )
        return SendRowsResponse(
            mtd=[], orders=[_serialize_order(o) for o in page], next_page_token=next_token
        )

    query = (
        db.query(MTDRecord)
        .options(*_mtd_load_options())
        .join(Order, MTDRecord.order_id == Order.id)
        .filter(who)
    )
    order_by: dict[str, Any] = {}
    if kind == "payroll":
        query = query.filter(_payroll_send_filter(include_paid, paid_since))
        matches = _search_filter(search)
        if matches is not None:
            query = query.filter(matches)
        # Same newest-first clock as the Payroll board, so pages stay in order
        # as the board shows them.
        order_by = {
            "sort": "newest",
            "created_column": func.coalesce(Order.created_at, MTDRecord.created_at),
            "created_at_of": _board_timestamp,
        }
    else:
        query = query.filter(_open_mtd_filter())
    page, next_token = paginate_keyset_by_created(
        query, model=MTDRecord, page_size=page_size, page_token=page_token, **order_by
    )
    orders = {row.order.id: row.order for row in page if row.order is not None}
    return SendRowsResponse(
        mtd=[_serialize_mtd(row) for row in page],
        orders=[_serialize_order(o) for o in orders.values()],
        next_page_token=next_token,
    )
