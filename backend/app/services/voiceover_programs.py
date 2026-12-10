"""School / program names that Add voiceover can pick from.

Source is the database, not what a browser has paged in. "Active" means the
order is still on Orders, MTD or unpaid Payroll: a mix marked Paid lives in the
Payroll Archive and is excluded.
"""
from __future__ import annotations

import uuid
from typing import Any, Optional

from sqlalchemy import and_, exists, false, func, or_
from sqlalchemy.orm import Session, aliased

from app.models.mtd_record import MTDRecord
from app.models.order import Order


def _name_key(name: str) -> str:
    return " ".join(name.split()).upper()


def _active_program_query(db: Session, *columns):
    """Rows of (school_gym_name, merged_form_order_id, *columns)."""
    # Aliased so these stay independent of any join the caller adds.
    paid = aliased(MTDRecord)
    unpaid = aliased(MTDRecord)
    archived = exists().where(paid.order_id == Order.id, paid.paid_at.isnot(None))
    on_mtd_or_payroll = exists().where(
        unpaid.order_id == Order.id,
        unpaid.paid_at.is_(None),
        or_(
            unpaid.in_mtd.is_(True),
            unpaid.in_payroll.is_(True),
            unpaid.status == "completed",
        ),
    )
    on_orders = and_(
        func.coalesce(Order.status, "") != "completed",
        func.coalesce(Order.is_past_order, false()).is_(False),
    )
    return (
        db.query(Order.school_gym_name, Order.merged_form_order_id, *columns)
        .select_from(Order)
        .filter(
            ~archived,
            # A form absorbed into a manual order is represented by that order.
            Order.merged_into_manual_order_id.is_(None),
            or_(on_mtd_or_payroll, on_orders),
        )
        .order_by(Order.created_at.desc(), Order.id)
    )


def _with_names(db: Session, query) -> list[tuple[str, Any]]:
    """(program name, row) pairs.

    Same fallback as the boards: an empty name comes from the merged form.
    The link column is text, so it is resolved here instead of in a join.
    """
    rows = query.all()
    wanted = {}
    for row in rows:
        if not (row[0] or "").strip() and row[1]:
            try:
                wanted[row[1]] = uuid.UUID(str(row[1]))
            except ValueError:
                continue
    forms = (
        dict(
            db.query(Order.id, Order.school_gym_name)
            .filter(Order.id.in_(list(wanted.values())))
            .all()
        )
        if wanted
        else {}
    )
    return [
        (((row[0] or "").strip() or forms.get(wanted.get(row[1])) or "").strip(), row)
        for row in rows
    ]


def list_program_names(db: Session) -> list[str]:
    """Distinct names (case and spacing ignored), A to Z."""
    seen: dict[str, str] = {}
    for name, _row in _with_names(db, _active_program_query(db)):
        if name:
            seen.setdefault(_name_key(name), name)
    return [seen[key] for key in sorted(seen)]


def match_program(
    db: Session,
    name: str,
    *,
    form_type: Optional[str] = None,
    cheer_form_subtype: Optional[str] = None,
    dance_form_subtype: Optional[str] = None,
) -> dict[str, Any]:
    """Order / MTD row a voiceover for this program should link to.

    Prefers a mix already on MTD or Payroll, newest first. Stays inside the
    chosen form and subcategory; empty values when nothing there matches.
    """
    query = _active_program_query(
        db, Order.id, MTDRecord.id, Order.team_name, Order.contact_name
    ).outerjoin(MTDRecord, MTDRecord.order_id == Order.id)
    if form_type:
        query = query.filter(Order.form_type == form_type)
    if form_type == "school-all-star-cheer" and cheer_form_subtype not in (None, "all"):
        query = query.filter(Order.cheer_form_subtype == cheer_form_subtype)
    if form_type == "school-all-star-dance" and dance_form_subtype not in (None, "all"):
        query = query.filter(Order.dance_form_subtype == dance_form_subtype)

    wanted = _name_key(name)
    matches = [row for n, row in _with_names(db, query) if _name_key(n) == wanted]
    best = next((r for r in matches if r[3] is not None), None) or (
        matches[0] if matches else None
    )
    if best is None:
        return {"order_id": None, "mtd_id": None, "team_name": None, "contact_name": None}
    return {
        "order_id": str(best[2]),
        "mtd_id": str(best[3]) if best[3] else None,
        "team_name": best[4],
        "contact_name": best[5],
    }
