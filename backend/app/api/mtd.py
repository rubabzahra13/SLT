import uuid
from datetime import datetime, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from app.core.database import get_db
from app.models.mtd_record import MTDRecord
from app.models.order import Order
from app.lib.delete_norm import allow_missing_query, missing_or_found
from app.lib.pagination import page_size_query, page_token_query, paginate_query
from app.lib.producer_assignment import (
    canonical_producer_assignment_key,
    resolve_producer_by_assignment_key,
)
from app.schemas.mtd_record import (
    MTDRecordSchema,
    MTDRecordCreateSchema,
    MTDRecordUpdateSchema,
    ManualScheduleCreateSchema,
)
from app.schemas.order import OrderSchema
from app.services.board_events import board_event_hub
from app.services.statement_invalidation import mark_statement_month_stale
from app.services.mtd_identity import (
    ORDER_ASSIGNMENT_KEYS,
    ORDER_COLLECTION_KEYS,
    ORDER_IDENTITY_KEYS,
    apply_assignment_writes_to_order,
    apply_collection_writes_to_order,
    apply_identity_writes_to_order,
    ensure_mtd_section_from_order,
    order_projection_for_mtd,
    section_for_form_type,
    strip_order_sot_from_mtd_payload,
)
from app.api.auth import require_full_access


class MtdListResponse(BaseModel):
    mtd: list[MTDRecordSchema]
    next_page_token: str | None = None


# Keep request bodies small (Supabase/PostgREST URL limits) and one Fluid
# invocation busy with I/O-bound deletes instead of N round-trips.
_MTD_BULK_DELETE_MAX = 100


class MtdBulkDeleteRequest(BaseModel):
    ids: list[str] = Field(..., min_length=1, max_length=_MTD_BULK_DELETE_MAX)


class MtdBulkDeleteResponse(BaseModel):
    deleted: int
    missing: int


class MtdMarkPaidRequest(BaseModel):
    ids: list[str] = Field(..., min_length=1, max_length=20000)


class MtdMarkPaidResponse(BaseModel):
    """paid = ids now paid (including already paid); missing = not found."""

    paid: int
    missing: int
    paid_at: datetime


router = APIRouter()

# form_type values that map to each board category filter.
_CATEGORY_FORM_TYPES: dict[str, tuple[str, ...]] = {
    "Cheer": ("school-all-star-cheer",),
    "Dance": ("school-all-star-dance",),
    "Marching Band": ("marching-band",),
    "Sports Entertainment": ("sports-entertainment",),
    "School Anthem": ("school-anthem",),
}


def is_valid_uuid(val: str) -> bool:
    try:
        uuid.UUID(val)
        return True
    except (ValueError, TypeError, AttributeError):
        return False


def _mtd_load_options():
    return (selectinload(MTDRecord.order),)


def _find_mtd(db: Session, mtd_id: str) -> MTDRecord | None:
    if not is_valid_uuid(mtd_id):
        return None
    parsed_uuid = uuid.UUID(mtd_id)
    return (
        db.query(MTDRecord)
        .options(*_mtd_load_options())
        .filter(
            (MTDRecord.id == parsed_uuid) | (MTDRecord.order_id == parsed_uuid)
        )
        .first()
    )


def _serialize_mtd(mtd: MTDRecord) -> MTDRecordSchema:
    """Project Order-SoT identity + assignment + collection onto MTD API shape."""
    base = MTDRecordSchema.model_validate(mtd)
    return base.model_copy(update=order_projection_for_mtd(mtd.order))


def _pop_order_sot_updates(data: dict) -> tuple[dict, dict, dict]:
    """Split payload into (identity, assignment, collection) Order-SoT updates."""
    identity = {
        k: data.pop(k)
        for k in list(data.keys())
        if k in ORDER_IDENTITY_KEYS
    }
    assignment = {
        k: data.pop(k)
        for k in list(data.keys())
        if k in ORDER_ASSIGNMENT_KEYS
    }
    collection = {
        k: data.pop(k)
        for k in list(data.keys())
        if k in ORDER_COLLECTION_KEYS
    }
    return identity, assignment, collection


def _mtd_live_filter():
    """Board + unpaid payroll (excludes paid archive)."""
    return MTDRecord.paid_at.is_(None)


def _mtd_board_filter():
    """Music-to-do only: on MTD and not yet moved to payroll."""
    return and_(
        MTDRecord.in_mtd.is_(True),
        or_(MTDRecord.in_payroll.is_(False), MTDRecord.in_payroll.is_(None)),
    )


def _mtd_payroll_unpaid_filter():
    """Unpaid payroll members — mirrors client isPayrollMember && !paid."""
    return (
        or_(MTDRecord.in_payroll.is_(True), MTDRecord.status == "completed"),
        MTDRecord.paid_at.is_(None),
    )


def _mtd_archive_filter():
    return MTDRecord.paid_at.isnot(None)


def _apply_mtd_scope(query, scope: str | None):
    """scope=live|board|payroll|archive|all (default all for compatibility)."""
    normalized = (scope or "all").strip().lower()
    if normalized == "live":
        return query.filter(_mtd_live_filter())
    if normalized == "board":
        return query.filter(_mtd_board_filter())
    if normalized == "payroll":
        unpaid = _mtd_payroll_unpaid_filter()
        return query.filter(unpaid[0], unpaid[1])
    if normalized == "archive":
        return query.filter(_mtd_archive_filter())
    return query


@router.get("/mtd", response_model=MtdListResponse)
def get_mtd_records(
    form_type: str | None = None,
    cheer_form_subtype: str | None = None,
    category: str | None = None,
    status: str | None = None,
    scope: str | None = None,
    page_size: int = Depends(page_size_query),
    page_token: str | None = Depends(page_token_query),
    db: Session = Depends(get_db)
):
    query = db.query(MTDRecord).options(*_mtd_load_options()).order_by(
        MTDRecord.created_at.desc(), MTDRecord.id.asc()
    )
    query = _apply_mtd_scope(query, scope)
    needs_order_join = bool(
        (cheer_form_subtype and cheer_form_subtype != "all")
        or form_type
        or (category and category != "All")
    )
    if needs_order_join:
        query = query.join(Order, MTDRecord.order_id == Order.id)
    if cheer_form_subtype and cheer_form_subtype != "all":
        query = query.filter(Order.cheer_form_subtype == cheer_form_subtype)
    elif form_type:
        query = query.filter(Order.form_type == form_type)
    if category and category != "All":
        form_types = _CATEGORY_FORM_TYPES.get(category)
        if form_types:
            query = query.filter(Order.form_type.in_(form_types))
        else:
            # Unknown label: empty result rather than scanning denorm column.
            return MtdListResponse(mtd=[], next_page_token=None)
    if status:
        query = query.filter(MTDRecord.status == status)
    page, next_token = paginate_query(
        query, page_size=page_size, page_token=page_token
    )
    return MtdListResponse(
        mtd=[_serialize_mtd(row) for row in page],
        next_page_token=next_token,
    )


@router.get("/mtd/{mtd_id}", response_model=MTDRecordSchema)
def get_mtd_record(mtd_id: str, db: Session = Depends(get_db)):
    mtd = _find_mtd(db, mtd_id)
    if not mtd:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MTD Record not found")
    return _serialize_mtd(mtd)


@router.post("/mtd", response_model=MTDRecordSchema, status_code=status.HTTP_201_CREATED)
def create_mtd_record(payload: MTDRecordCreateSchema, db: Session = Depends(get_db), _: None = Depends(require_full_access)):
    data = payload.model_dump()
    order_id = data.get("order_id")
    # Drop any Order-SoT keys from the insert payload (create must not write them).
    _pop_order_sot_updates(data)

    # Resolve legacy order ids to the real UUID FK before insert.
    linked_order = None
    if order_id is not None:
        from app.api.orders import _find_order

        linked_order = _find_order(db, str(order_id))
        if linked_order:
            data["order_id"] = linked_order.id
            order_id = linked_order.id
        elif not isinstance(order_id, uuid.UUID):
            data["order_id"] = None
            order_id = None

    # Phase 4 rule: every MTD row must link to an order.
    if not order_id or not linked_order:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="order_id is required: MTD rows cannot be unlinked",
        )

    # Create only links the board row. Order already holds identity /
    # assignment / collection SoT: applying empty create defaults here
    # wiped producers, mix dates, and form fields on move-to-MTD.
    # Intentional SoT edits go through PATCH /mtd or Orders APIs.
    data = strip_order_sot_from_mtd_payload(data)

    # 1:1 with orders when order_id is set (uq_mtd_records_order_id).
    existing_mtd = (
        db.query(MTDRecord)
        .options(*_mtd_load_options())
        .filter(MTDRecord.order_id == order_id)
        .first()
    )

    if existing_mtd:
        for field, value in data.items():
            if value is not None and hasattr(existing_mtd, field):
                setattr(existing_mtd, field, value)
        ensure_mtd_section_from_order(existing_mtd, linked_order)
        _invalidate_statement_for_mtd(db, existing_mtd, "update")
        db.commit()
        db.refresh(existing_mtd)
        return _serialize_mtd(_find_mtd(db, str(existing_mtd.id)) or existing_mtd)

    # Only pass columns that still exist on mtd_records.
    mtd_kwargs = {
        k: v
        for k, v in data.items()
        if v is not None and hasattr(MTDRecord, k) and k != "order_id"
    }
    if not mtd_kwargs.get("section"):
        mtd_kwargs["section"] = section_for_form_type(linked_order.form_type)
    if mtd_kwargs.get("price") is None:
        mtd_kwargs["price"] = linked_order.price or 0
    if linked_order.price_compliance:
        mtd_kwargs.setdefault("price_compliance", linked_order.price_compliance)

    mtd = MTDRecord(
        order_id=order_id,
        **mtd_kwargs,
    )
    db.add(mtd)
    _invalidate_statement_for_mtd(db, mtd, "create")
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raced = (
            db.query(MTDRecord)
            .options(*_mtd_load_options())
            .filter(MTDRecord.order_id == order_id)
            .first()
        )
        if raced:
            return _serialize_mtd(raced)
        raise
    db.refresh(mtd)
    return _serialize_mtd(_find_mtd(db, str(mtd.id)) or mtd)


@router.patch("/mtd/{mtd_id}", response_model=MTDRecordSchema)
def update_mtd_record(mtd_id: str, payload: MTDRecordUpdateSchema, db: Session = Depends(get_db), _: None = Depends(require_full_access)):
    mtd = _find_mtd(db, mtd_id)
    if not mtd:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MTD Record not found")

    update_data = payload.model_dump(exclude_unset=True)
    identity_updates, assignment_updates, collection_updates = _pop_order_sot_updates(
        update_data
    )

    for key, value in update_data.items():
        if hasattr(mtd, key):
            setattr(mtd, key, value)

    linked_order = None
    if mtd.order_id:
        linked_order = db.query(Order).filter(Order.id == mtd.order_id).first()

    if not linked_order:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="MTD row is missing linked order_id: cannot update",
        )

    # Phase 3-5: identity + assignment + collection writes → Orders only.
    if identity_updates:
        apply_identity_writes_to_order(linked_order, identity_updates)
    if assignment_updates:
        apply_assignment_writes_to_order(db, linked_order, assignment_updates)
    if collection_updates:
        apply_collection_writes_to_order(linked_order, collection_updates)

    unset = payload.model_dump(exclude_unset=True)
    if "in_mtd" in unset:
        if mtd.in_mtd:
            linked_order.status = "in_mtd"
        elif linked_order.status == "in_mtd":
            linked_order.status = "active"
    if "status" in unset and mtd.status == "completed":
        linked_order.status = "completed"

    action = "update"
    if "paid_at" in unset and mtd.paid_at:
        action = "paid"
    elif "in_payroll" in unset or "completed_at" in unset:
        action = "complete" if mtd.in_payroll or mtd.completed_at else "update"
    _invalidate_statement_for_mtd(db, mtd, action)
    db.commit()
    refreshed = _find_mtd(db, str(mtd.id)) or mtd
    _publish_mtd_updated(refreshed)
    return _serialize_mtd(refreshed)


def _publish_mtd_updated(mtd: MTDRecord) -> None:
    from app.services.form_chip_cache import invalidate_mtd_read_caches

    invalidate_mtd_read_caches()
    board_event_hub.publish(
        {
            "type": "mtd.updated",
            "mtd": _serialize_mtd(mtd).model_dump(mode="json"),
        }
    )


def _invalidate_statement_for_mtd(db: Session, mtd: MTDRecord, action: str) -> None:
    order = mtd.order
    if order is None and mtd.order_id:
        order = db.query(Order).filter(Order.id == mtd.order_id).first()
    when = mtd.completed_at or (order.mix_end_date if order else None) or mtd.updated_at
    mark_statement_month_stale(
        db,
        entry_id=str(mtd.id),
        action=action,
        when=when,
        producer_id=order.assigned_producer_id if order else None,
        producer_key=order.assigned_producer if order else None,
    )


def _parse_mtd_uuids(raw_ids: list[str]) -> list[uuid.UUID]:
    seen: set[uuid.UUID] = set()
    out: list[uuid.UUID] = []
    for raw in raw_ids:
        value = str(raw or "").strip()
        if not is_valid_uuid(value):
            continue
        parsed = uuid.UUID(value)
        if parsed in seen:
            continue
        seen.add(parsed)
        out.append(parsed)
    return out


def _bulk_delete_mtd_rows(db: Session, ids: list[uuid.UUID]) -> int:
    """Delete MTD rows + linked orders/addons. Returns deleted MTD count.

    Selects only id/order_id (no row payloads) and uses set-based deletes to
    cut Supabase egress and keep the Fluid CPU path I/O-bound.
    """
    from app.models.payroll_addon import PayrollAddon

    if not ids:
        return 0

    rows = (
        db.query(MTDRecord.id, MTDRecord.order_id, MTDRecord.completed_at)
        .filter(or_(MTDRecord.id.in_(ids), MTDRecord.order_id.in_(ids)))
        .all()
    )
    if not rows:
        return 0

    mtd_ids = [row.id for row in rows]
    order_ids = [row.order_id for row in rows if row.order_id]
    order_meta = {
        o.id: o
        for o in db.query(Order.id, Order.assigned_producer_id, Order.assigned_producer, Order.mix_end_date)
        .filter(Order.id.in_(order_ids))
        .all()
    } if order_ids else {}
    for row in rows:
        order = order_meta.get(row.order_id)
        mark_statement_month_stale(
            db,
            entry_id=str(row.id),
            action="delete",
            when=row.completed_at or (order.mix_end_date if order else None),
            producer_id=order.assigned_producer_id if order else None,
            producer_key=order.assigned_producer if order else None,
        )

    db.query(PayrollAddon).filter(PayrollAddon.mtd_id.in_(mtd_ids)).delete(
        synchronize_session=False
    )
    if order_ids:
        db.query(PayrollAddon).filter(PayrollAddon.order_id.in_(order_ids)).delete(
            synchronize_session=False
        )

    deleted = (
        db.query(MTDRecord)
        .filter(MTDRecord.id.in_(mtd_ids))
        .delete(synchronize_session=False)
    )
    if order_ids:
        db.query(Order).filter(Order.id.in_(order_ids)).delete(
            synchronize_session=False
        )
    return int(deleted or 0)


def _mark_mtd_rows_paid(
    db: Session, ids: list[uuid.UUID], paid_at: datetime
) -> int:
    """Set-based "mark as paid". Returns how many of the ids exist.

    The caller commits once, so the whole request is saved or none of it is.
    Rows already paid keep their original date.
    """
    rows = (
        db.query(
            MTDRecord.id,
            MTDRecord.order_id,
            MTDRecord.completed_at,
            MTDRecord.paid_at,
            Order.assigned_producer_id,
            Order.assigned_producer,
            Order.mix_end_date,
        )
        .outerjoin(Order, Order.id == MTDRecord.order_id)
        .filter(or_(MTDRecord.id.in_(ids), MTDRecord.order_id.in_(ids)))
        .all()
    )
    due = [row for row in rows if row.paid_at is None]
    if not due:
        return len(rows)

    db.query(MTDRecord).filter(
        MTDRecord.id.in_([row.id for row in due]), MTDRecord.paid_at.is_(None)
    ).update(
        {
            MTDRecord.paid_at: paid_at,
            MTDRecord.in_payroll: True,
            MTDRecord.status: "completed",
            MTDRecord.record_status: "Completed",
        },
        synchronize_session=False,
    )
    order_ids = [row.order_id for row in due if row.order_id]
    if order_ids:
        db.query(Order).filter(Order.id.in_(order_ids)).update(
            {Order.status: "completed"}, synchronize_session=False
        )

    # One stale mark per producer and month, not one per mix.
    slots = {}
    for row in due:
        when = row.completed_at or row.mix_end_date
        key = (row.assigned_producer_id, row.assigned_producer, str(when)[:7])
        slots.setdefault(key, (row, when))
    for row, when in slots.values():
        mark_statement_month_stale(
            db,
            entry_id=str(row.id),
            action="paid",
            when=when,
            producer_id=row.assigned_producer_id,
            producer_key=row.assigned_producer,
        )
    return len(rows)


@router.post("/mtd/mark-paid", response_model=MtdMarkPaidResponse)
def mark_mtd_records_paid(
    payload: MtdMarkPaidRequest,
    db: Session = Depends(get_db),
    _: None = Depends(require_full_access),
):
    """Move many payroll mixes to the Archive in one all-or-nothing request."""
    ids = _parse_mtd_uuids(payload.ids)
    paid_at = datetime.now(timezone.utc)
    found = _mark_mtd_rows_paid(db, ids, paid_at) if ids else 0
    db.commit()

    from app.services.form_chip_cache import invalidate_order_read_caches

    invalidate_order_read_caches()
    return MtdMarkPaidResponse(
        paid=found, missing=max(0, len(ids) - found), paid_at=paid_at
    )


@router.post("/mtd/bulk-delete", response_model=MtdBulkDeleteResponse)
def bulk_delete_mtd_records(
    payload: MtdBulkDeleteRequest,
    db: Session = Depends(get_db),
    _: None = Depends(require_full_access),
):
    """Permanently delete many archived payroll mixes in one lean request."""
    ids = _parse_mtd_uuids(payload.ids)
    if not ids:
        return MtdBulkDeleteResponse(deleted=0, missing=len(payload.ids))

    deleted = _bulk_delete_mtd_rows(db, ids)
    db.commit()

    from app.services.form_chip_cache import invalidate_order_read_caches

    invalidate_order_read_caches()
    # Idempotent: already-gone ids count as missing, not errors.
    missing = max(0, len(ids) - deleted)
    return MtdBulkDeleteResponse(deleted=deleted, missing=missing)


@router.delete("/mtd/{mtd_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_mtd_record(
    mtd_id: str,
    db: Session = Depends(get_db),
    _: None = Depends(require_full_access),
    allow_missing: bool = Depends(allow_missing_query),
):
    """Permanently delete an archived payroll mix (and its linked order)."""
    ids = _parse_mtd_uuids([mtd_id])
    if not ids:
        if allow_missing:
            return None
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="MTD Record not found"
        )

    deleted = _bulk_delete_mtd_rows(db, ids)
    if deleted == 0:
        if missing_or_found(
            None, allow_missing=allow_missing, detail="MTD Record not found"
        ):
            return None

    db.commit()
    from app.services.form_chip_cache import invalidate_order_read_caches

    invalidate_order_read_caches()
    return None


@router.post("/mtd/manual-schedule", response_model=OrderSchema, status_code=status.HTTP_201_CREATED)
def create_manual_schedule_entry(
    payload: ManualScheduleCreateSchema,
    db: Session = Depends(get_db),
    _: None = Depends(require_full_access)
):
    data = payload.model_dump()
    assigned_prod_str = data.pop("assigned_producer", None)

    category = data.get("category") or "Cheer"
    form_type = data.get("form_type") or "school-all-star-cheer"
    # Subtype is exclusive by form family: never store dance subtype on cheer (or vice versa).
    if form_type == "school-all-star-cheer":
        cheer_form_subtype = data.get("cheer_form_subtype") or "all-star-cheer"
        dance_form_subtype = None
    elif form_type == "school-all-star-dance":
        cheer_form_subtype = None
        dance_form_subtype = data.get("dance_form_subtype") or "pom"
    else:
        cheer_form_subtype = None
        dance_form_subtype = None

    contact = (data.get("contact_name") or data.get("coach_name") or "").strip() or None
    program = data.get("program_name")
    school_program = data.get("school_program_name")
    identity = (
        program
        or school_program
        or data.get("gym_name")
        or data.get("school_gym_name") or data.get("school_name")
        or ""
    ).strip() or None
    # customer_name / contact_name are people: never seed from school/org identity.

    # One identity column: school_gym_name (Gym / School / Program / Org).
    school_gym_name = (
        data.get("school_gym_name")
        or data.get("school_name")
        or data.get("gym_name")
        or school_program
        or identity
    )
    team_name = data.get("team_name")

    order = Order(
        form_type=form_type,
        cheer_form_subtype=cheer_form_subtype,
        dance_form_subtype=dance_form_subtype,
        customer_name=contact,
        contact_name=contact,
        school_gym_name=school_gym_name,
        team_name=team_name,
        coach_email=data.get("coach_email") or data.get("email"),
        billing_person_email=(
            data.get("billing_person_email")
            or data.get("youth_rec_extra_email_address")
            or data.get("email_address")
            or None
        ),
        package=(
            "SCHOOL ANTHEMS"
            if form_type == "school-anthem"
            else (data.get("package") or "Standard")
        ),
        package_type="SCHOOL ANTHEMS" if form_type == "school-anthem" else None,
        mix_start_date=data.get("mix_start_date"),
        mix_end_date=data.get("mix_end_date"),
        order_status="Complete",
        status="new",
        price=1250.0 if form_type == "school-anthem" else 0.0,
        is_manual_entry=True,
        routine_notes=data.get("routine_notes"),
        music_affiliate=data.get("music_affiliate"),
        time_length_of_mix=data.get("time_length_of_mix"),
        song_list_suggestions=data.get("song_list_suggestions"),
        custom_voiceovers=data.get("custom_voiceovers"),
        received_eight_count_sheet=data.get("received_eight_count_sheet"),
        have_songs="HAVE SONGS" if data.get("song_list_suggestions") else "NEED SONGS",
    )
    if assigned_prod_str:
        producer = resolve_producer_by_assignment_key(db, assigned_prod_str)
        order.assigned_producer_id = producer.id if producer else None
        order.assigned_producer = (
            canonical_producer_assignment_key(producer)
            if producer
            else assigned_prod_str.strip().upper()
        )

    db.add(order)
    db.commit()
    db.refresh(order)
    from app.services.form_chip_cache import invalidate_order_read_caches

    invalidate_order_read_caches()
    return order
