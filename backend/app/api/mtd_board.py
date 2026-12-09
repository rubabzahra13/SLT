"""Paged MTD / payroll board + counts + CSV export for unbounded growth."""
from __future__ import annotations

import csv
import io
import time

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.auth import get_current_user, get_stream_user
from app.api.mtd import (
    MtdListResponse,
    _apply_mtd_scope,
    _mtd_load_options,
    _serialize_mtd,
)
from app.core.database import SessionLocal, get_db
from app.lib.created_at_bounds import apply_created_at_bounds
from app.lib.csv_export import (
    CSV_UTF8_BOM,
    csv_cheer_subtype,
    csv_content_disposition,
    csv_dance_subtype,
    csv_date,
    csv_datetime,
    csv_export_filename,
    csv_form_type,
    csv_money,
    csv_status,
    csv_text,
)
from app.lib.pagination import page_token_query, paginate_keyset_by_created
from app.lib.producer_assignment import (
    canonical_producer_assignment_key,
    normalize_producer_key,
    resolve_producer_by_assignment_key,
)
from app.models.mtd_record import MTDRecord
from app.models.order import Order
from app.models.user import User
from app.services.form_chip_cache import (
    MTD_COUNTS_TTL_S as _MTD_COUNTS_TTL_S,
    mtd_counts_cache as _mtd_counts_cache,
)

router = APIRouter()

BOARD_DEFAULT_PAGE_SIZE = 50

_FORM_TYPES = (
    "school-all-star-cheer",
    "school-all-star-dance",
    "marching-band",
    "sports-entertainment",
    "school-anthem",
)

_CHEER_SUBTYPES = (
    "all-star-cheer",
    "school-cheer-viroc-yes",
    "school-cheer-viroc-no",
    "youth-rec-cheer",
)

_DANCE_SUBTYPES = (
    "pom",
    "hip-hop",
    "team-performance-variety",
    "gameday",
    "jazz-kick",
)

_CATEGORY_FORM_TYPES: dict[str, tuple[str, ...]] = {
    "Cheer": ("school-all-star-cheer",),
    "Dance": ("school-all-star-dance",),
    "Marching Band": ("marching-band",),
    "Sports Entertainment": ("sports-entertainment",),
    "School Anthem": ("school-anthem",),
}


class MtdBoardCounts(BaseModel):
    all: int = 0
    by_form_type: dict[str, int] = Field(default_factory=dict)
    by_category: dict[str, int] = Field(default_factory=dict)
    by_cheer_form_subtype: dict[str, int] = Field(default_factory=dict)
    by_dance_form_subtype: dict[str, int] = Field(default_factory=dict)


class MtdBoardCountsResponse(BaseModel):
    counts: MtdBoardCounts


def _mtd_board_query(
    db: Session,
    *,
    scope: str,
    form_type: str | None,
    cheer_form_subtype: str | None,
    category: str | None,
    search: str | None,
    status: str | None,
    created_after: str | None = None,
    created_before: str | None = None,
    assigned_producer: str | None = None,
):
    query = db.query(MTDRecord).options(*_mtd_load_options())
    query = _apply_mtd_scope(query, scope)
    # Timestamp column is the order intake time, not when the MTD row was inserted.
    query = query.outerjoin(Order, MTDRecord.order_id == Order.id)
    query = apply_created_at_bounds(
        query,
        func.coalesce(Order.created_at, MTDRecord.created_at),
        created_after,
        created_before,
    )

    if cheer_form_subtype and cheer_form_subtype not in ("all", "All"):
        query = query.filter(Order.cheer_form_subtype == cheer_form_subtype)
    elif form_type and form_type not in ("all", "All"):
        query = query.filter(Order.form_type == form_type)

    if category and category != "All":
        form_types = _CATEGORY_FORM_TYPES.get(category)
        if form_types:
            query = query.filter(Order.form_type.in_(form_types))
        else:
            query = query.filter(False)

    if status and status != "all":
        query = query.filter(MTDRecord.status == status)

    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Order.school_gym_name.ilike(term),
                Order.team_name.ilike(term),
                Order.coach_name.ilike(term),
                Order.contact_name.ilike(term),
                MTDRecord.invoice.ilike(term),
                MTDRecord.section.ilike(term),
            )
        )

    raw_assigned = (assigned_producer or "").strip()
    if raw_assigned and raw_assigned.lower() not in ("all", "all producers"):
        producer = resolve_producer_by_assignment_key(db, raw_assigned)
        if producer is not None:
            key_norm = normalize_producer_key(
                canonical_producer_assignment_key(producer)
            )
            name_norm = normalize_producer_key(producer.name)
            initials_norm = normalize_producer_key(producer.initials)
            clauses = [Order.assigned_producer_id == producer.id]
            for candidate in (key_norm, name_norm, initials_norm):
                if candidate:
                    clauses.append(func.upper(Order.assigned_producer) == candidate)
            query = query.filter(or_(*clauses))
        else:
            query = query.filter(
                func.upper(Order.assigned_producer)
                == normalize_producer_key(raw_assigned)
            )

    return query


def _board_timestamp(row: MTDRecord):
    """Same clock as the Timestamp column: order intake, else the MTD row."""
    order = getattr(row, "order", None)
    order_created = getattr(order, "created_at", None) if order is not None else None
    return order_created if order_created is not None else row.created_at


def _mtd_counts_cache_key(
    *,
    scope: str,
    form_type: str | None,
    cheer_form_subtype: str | None,
    category: str | None,
    search: str | None,
) -> str:
    return "|".join(
        [
            "v1",
            scope or "live",
            form_type or "",
            cheer_form_subtype or "",
            category or "",
            (search or "").strip().lower(),
        ]
    )


@router.get("/mtd/board", response_model=MtdListResponse)
def get_mtd_board(
    scope: str = "live",
    form_type: str | None = None,
    cheer_form_subtype: str | None = None,
    category: str | None = None,
    search: str | None = None,
    status: str | None = None,
    created_after: str | None = None,
    created_before: str | None = None,
    assigned_producer: str | None = None,
    page_size: int | None = Query(None, ge=1, le=500),
    page_token: str | None = Depends(page_token_query),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    size = page_size if page_size is not None else BOARD_DEFAULT_PAGE_SIZE
    query = _mtd_board_query(
        db,
        scope=scope,
        form_type=form_type,
        cheer_form_subtype=cheer_form_subtype,
        category=category,
        search=search,
        status=status,
        created_after=created_after,
        created_before=created_before,
        assigned_producer=assigned_producer,
    )
    page, next_token = paginate_keyset_by_created(
        query,
        model=MTDRecord,
        page_size=size,
        page_token=page_token,
        sort="newest",
        created_column=func.coalesce(Order.created_at, MTDRecord.created_at),
        created_at_of=_board_timestamp,
    )
    return MtdListResponse(
        mtd=[_serialize_mtd(row) for row in page],
        next_page_token=next_token,
    )


@router.get("/mtd/counts", response_model=MtdBoardCountsResponse)
def get_mtd_counts(
    scope: str = "live",
    form_type: str | None = None,
    cheer_form_subtype: str | None = None,
    category: str | None = None,
    search: str | None = None,
    _: User = Depends(get_stream_user),
):
    """Scope badges + form chips. Warm responses skip the DB pool entirely."""
    search_q = (search or "").strip()
    cache_key: str | None = None
    if not search_q:
        cache_key = _mtd_counts_cache_key(
            scope=scope,
            form_type=form_type,
            cheer_form_subtype=cheer_form_subtype,
            category=category,
            search=None,
        )
        hit = _mtd_counts_cache.get(cache_key)
        now = time.monotonic()
        if hit and now - hit[0] < _MTD_COUNTS_TTL_S:
            return MtdBoardCountsResponse(counts=MtdBoardCounts(**hit[1]))

    db = SessionLocal()
    try:
        return _get_mtd_counts_db(
            db,
            scope=scope,
            form_type=form_type,
            cheer_form_subtype=cheer_form_subtype,
            category=category,
            search=search,
            search_q=search_q,
            cache_key=cache_key,
        )
    finally:
        db.close()


def _get_mtd_counts_db(
    db: Session,
    *,
    scope: str,
    form_type: str | None,
    cheer_form_subtype: str | None,
    category: str | None,
    search: str | None,
    search_q: str,
    cache_key: str | None,
):
    base = _mtd_board_query(
        db,
        scope=scope,
        form_type=form_type,
        cheer_form_subtype=cheer_form_subtype,
        category=category,
        search=search,
        status=None,
    )

    def _count(q) -> int:
        return int(q.with_entities(func.count(MTDRecord.id)).scalar() or 0)

    # Form / subtype chips are unscoped by the active tab (Orders pattern).
    chip_base = db.query(MTDRecord)
    chip_base = _apply_mtd_scope(chip_base, scope)
    chip_base = chip_base.outerjoin(Order, MTDRecord.order_id == Order.id)
    if search_q:
        term = f"%{search_q}%"
        chip_base = chip_base.filter(
            or_(
                Order.school_gym_name.ilike(term),
                Order.team_name.ilike(term),
                Order.coach_name.ilike(term),
                Order.contact_name.ilike(term),
                MTDRecord.invoice.ilike(term),
                MTDRecord.section.ilike(term),
            )
        )

    by_form = {ft: 0 for ft in _FORM_TYPES}
    for ft, n in (
        chip_base.with_entities(Order.form_type, func.count(MTDRecord.id))
        .group_by(Order.form_type)
        .all()
    ):
        if ft in by_form:
            by_form[ft] = int(n or 0)

    by_cheer = {st: 0 for st in _CHEER_SUBTYPES}
    for st, n in (
        chip_base.filter(Order.form_type == "school-all-star-cheer")
        .with_entities(Order.cheer_form_subtype, func.count(MTDRecord.id))
        .group_by(Order.cheer_form_subtype)
        .all()
    ):
        if st in by_cheer:
            by_cheer[st] = int(n or 0)

    by_dance = {st: 0 for st in _DANCE_SUBTYPES}
    for st, n in (
        chip_base.filter(Order.form_type == "school-all-star-dance")
        .with_entities(Order.dance_form_subtype, func.count(MTDRecord.id))
        .group_by(Order.dance_form_subtype)
        .all()
    ):
        if st in by_dance:
            by_dance[st] = int(n or 0)

    # Category totals = sum of form buckets (was 5 extra COUNT queries).
    by_cat = {
        cat: sum(by_form.get(ft, 0) for ft in forms)
        for cat, forms in _CATEGORY_FORM_TYPES.items()
    }

    counts = MtdBoardCounts(
        all=_count(base),
        by_form_type=by_form,
        by_category=by_cat,
        by_cheer_form_subtype=by_cheer,
        by_dance_form_subtype=by_dance,
    )
    if cache_key is not None:
        _mtd_counts_cache[cache_key] = (time.monotonic(), counts.model_dump())
    return MtdBoardCountsResponse(counts=counts)


# Same hard caps as Orders CSV — keep Fluid peak memory bounded.
_EXPORT_ROW_CAP = 5000
_EXPORT_PAGE_SIZE = 250
_EXPORT_CSV_HEADERS = [
    "ID",
    "Timestamp",
    "Form",
    "Cheer Subtype",
    "Dance Subtype",
    "Program",
    "Team",
    "Coach",
    "Contact",
    "Package",
    "Invoice #",
    "Assigned Producer",
    "Mix Start Date",
    "Mix Due Date",
    "Status",
    "Package Price",
]


@router.get("/mtd/export.csv")
def export_mtd_csv(
    scope: str = "board",
    form_type: str | None = None,
    cheer_form_subtype: str | None = None,
    category: str | None = None,
    search: str | None = None,
    status: str | None = None,
    created_after: str | None = None,
    created_before: str | None = None,
    assigned_producer: str | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    """Stream matching MTD board rows as CSV (same filters as /mtd/board)."""
    query = _mtd_board_query(
        db,
        scope=scope,
        form_type=form_type,
        cheer_form_subtype=cheer_form_subtype,
        category=category,
        search=search,
        status=status,
        created_after=created_after,
        created_before=created_before,
        assigned_producer=assigned_producer,
    )
    query = query.order_by(
        func.coalesce(Order.created_at, MTDRecord.created_at).desc(),
        MTDRecord.id.desc(),
    )
    filename = csv_export_filename("MTD_Export")

    def iter_csv_chunks():
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(_EXPORT_CSV_HEADERS)
        yield CSV_UTF8_BOM + buf.getvalue()

        fetched = 0
        while fetched < _EXPORT_ROW_CAP:
            take = min(_EXPORT_PAGE_SIZE, _EXPORT_ROW_CAP - fetched)
            rows = query.offset(fetched).limit(take).all()
            if not rows:
                break
            buf = io.StringIO()
            writer = csv.writer(buf)
            for row in rows:
                order = getattr(row, "order", None)
                created = _board_timestamp(row)
                writer.writerow(
                    [
                        csv_text(row.id),
                        csv_datetime(created),
                        csv_form_type(
                            order.form_type if order is not None else ""
                        ),
                        csv_cheer_subtype(
                            order.cheer_form_subtype
                            if order is not None
                            else ""
                        ),
                        csv_dance_subtype(
                            order.dance_form_subtype
                            if order is not None
                            else ""
                        ),
                        csv_text(
                            order.school_gym_name if order is not None else ""
                        ),
                        csv_text(order.team_name if order is not None else ""),
                        csv_text(order.coach_name if order is not None else ""),
                        csv_text(
                            order.contact_name if order is not None else ""
                        ),
                        csv_text(order.package if order is not None else ""),
                        csv_text(row.invoice),
                        csv_text(
                            order.assigned_producer
                            if order is not None
                            else ""
                        ),
                        csv_date(
                            order.mix_start_date if order is not None else ""
                        ),
                        csv_date(
                            order.mix_end_date if order is not None else ""
                        ),
                        csv_status(row.status),
                        csv_money(row.price),
                    ]
                )
            yield buf.getvalue()
            n = len(rows)
            fetched += n
            db.expire_all()
            if n < take:
                break

    return StreamingResponse(
        iter_csv_chunks(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": csv_content_disposition(filename),
        },
    )
