"""Lean one-producer × one-month statement rows from Orders SoT.

Uses saved `producer_payout` / `rate_used` on Orders (board SoT) plus
payroll_addons. Avoids loading the whole payroll board into memory.
"""
from __future__ import annotations

from calendar import monthrange
from datetime import date, datetime, time, timezone
from decimal import Decimal
from typing import Any, Optional
from uuid import UUID

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session, joinedload

from app.models.mtd_record import MTDRecord
from app.models.order import Order
from app.models.payroll_addon import PayrollAddon
from app.models.producer import Producer

FORM_LABELS = {
    "school-all-star-cheer": "School / All Star Cheer",
    "school-all-star-dance": "School / All Star Dance",
    "sports-entertainment": "Sports & Entertainment",
    "marching-band": "Marching Band",
    "voiceover": "Voiceover",
}

TEASER_CAP = 5
DANCE_EXTRA_SONG_RATE = Decimal("15")
DANCE_EXTRA_TIME_RATE = Decimal("30")


def month_bounds(year: int, month: int) -> tuple[datetime, datetime]:
    start = datetime(year, month, 1, tzinfo=timezone.utc)
    last = monthrange(year, month)[1]
    end = datetime(year, month, last, 23, 59, 59, tzinfo=timezone.utc)
    return start, end


def clipped_month_bounds(
    year: int,
    month: int,
    clip_start: Optional[date] = None,
    clip_end: Optional[date] = None,
) -> tuple[datetime, datetime]:
    start, end = month_bounds(year, month)
    if clip_start:
        start = max(start, datetime.combine(clip_start, time.min, tzinfo=timezone.utc))
    if clip_end:
        end = min(end, datetime.combine(clip_end, time.max, tzinfo=timezone.utc))
    return start, end


def day_in_ranges(day: date, ranges: Optional[list[tuple[date, date]]]) -> bool:
    if not ranges:
        return True
    return any(start <= day <= end for start, end in ranges)


def ranges_touching_month(
    year: int, month: int, ranges: list[tuple[date, date]]
) -> list[tuple[date, date]]:
    first = date(year, month, 1)
    last = date(year, month, monthrange(year, month)[1])
    out: list[tuple[date, date]] = []
    for start, end in ranges:
        lo = max(start, first)
        hi = min(end, last)
        if lo <= hi:
            out.append((lo, hi))
    return out


def _money(value: Any) -> str:
    try:
        amount = float(value or 0)
    except (TypeError, ValueError):
        return ""
    if abs(amount) < 0.0001:
        return ""
    if amount == int(amount):
        return f"${int(amount):,}"
    return f"${amount:,.2f}"


def _signed_misc(value: Any) -> str:
    try:
        amount = float(value or 0)
    except (TypeError, ValueError):
        return ""
    if abs(amount) < 0.0001:
        return ""
    sign = "+" if amount > 0 else "-"
    body = _money(abs(amount)).lstrip("$")
    return f"{sign}${body}"


def _pct(rate: Any) -> str:
    if rate is None:
        return "Default"
    try:
        return f"{float(rate) * 100:.0f}%"
    except (TypeError, ValueError):
        return "Default"


def _iso_day(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    text = str(value).strip()
    return text[:10] if text else ""


def _is_truthy_rush(value: Any) -> bool:
    if value is True:
        return True
    text = str(value or "").strip().lower()
    return text in {"1", "true", "yes", "y", "rush"}


def _dec(value: Any) -> Decimal:
    try:
        return Decimal(str(value or 0))
    except Exception:
        return Decimal("0")


def build_month_rows(
    db: Session,
    producer: Producer,
    year: int,
    month: int,
    *,
    clip_start: Optional[date] = None,
    clip_end: Optional[date] = None,
    ranges: Optional[list[tuple[date, date]]] = None,
) -> list[dict[str, Any]]:
    # Multi-range (2-week with a gap): only days inside those ranges.
    active_ranges = ranges
    if active_ranges is None and (clip_start or clip_end):
        month_start, month_end = month_bounds(year, month)
        active_ranges = [
            (
                clip_start or month_start.date(),
                clip_end or month_end.date(),
            )
        ]
    if active_ranges:
        active_ranges = ranges_touching_month(year, month, active_ranges)
        if not active_ranges:
            return []
        start = datetime.combine(min(r[0] for r in active_ranges), time.min, tzinfo=timezone.utc)
        end = datetime.combine(max(r[1] for r in active_ranges), time.max, tzinfo=timezone.utc)
    else:
        start, end = month_bounds(year, month)
    if end < start:
        return []
    name_upper = (producer.name or "").upper()
    initials_upper = (producer.initials or "").upper()

    mixes = (
        db.query(MTDRecord)
        .options(joinedload(MTDRecord.order))
        .join(Order, Order.id == MTDRecord.order_id)
        .filter(
            or_(
                MTDRecord.in_payroll.is_(True),
                func.lower(func.coalesce(MTDRecord.status, "")) == "completed",
                func.lower(func.coalesce(MTDRecord.record_status, "")) == "completed",
            ),
            or_(
                Order.assigned_producer_id == producer.id,
                func.upper(func.coalesce(Order.assigned_producer, "")) == name_upper,
                func.upper(func.coalesce(Order.assigned_producer, "")) == initials_upper,
            ),
            # Statement date: completed_at preferred, else mix_end_date text.
            or_(
                and_(MTDRecord.completed_at.isnot(None), MTDRecord.completed_at >= start, MTDRecord.completed_at <= end),
                and_(
                    MTDRecord.completed_at.is_(None),
                    Order.mix_end_date.isnot(None),
                    Order.mix_end_date >= start.date().isoformat(),
                    Order.mix_end_date <= end.date().isoformat(),
                ),
            ),
        )
        .all()
    )

    mtd_ids = [m.id for m in mixes]
    order_ids = [m.order_id for m in mixes if m.order_id]

    addons = (
        db.query(PayrollAddon)
        .filter(
            or_(
                PayrollAddon.producer_id == producer.id,
                func.upper(func.coalesce(PayrollAddon.producer_initials, "")) == initials_upper,
                func.upper(func.coalesce(PayrollAddon.producer_initials, "")) == name_upper,
            )
        )
        .all()
    )

    rows: list[dict[str, Any]] = []
    used_addon_ids: set[UUID] = set()

    for mtd in mixes:
        order = mtd.order
        if not order:
            continue
        statement_day = _iso_day(mtd.completed_at) or _iso_day(order.mix_end_date)
        try:
            day = date.fromisoformat(statement_day[:10]) if statement_day else None
        except ValueError:
            day = None
        if day and not day_in_ranges(day, active_ranges):
            continue
        form_type = order.form_type or "school-all-star-cheer"
        is_dance = form_type == "school-all-star-dance"
        base = _dec(order.producer_payout)

        mix_addons = [
            a
            for a in addons
            if (a.mtd_id and a.mtd_id == mtd.id)
            or (a.order_id and a.order_id == order.id)
        ]
        rush_addon = next((a for a in mix_addons if a.addon_type == "rush_fee"), None)
        misc_addon = next((a for a in mix_addons if a.addon_type == "misc_adjustment"), None)
        rush_pay = Decimal("0")
        rush_label = ""
        if rush_addon:
            used_addon_ids.add(rush_addon.id)
            rate = _dec(rush_addon.compensation_rate if rush_addon.compensation_rate is not None else producer.rush_fee_rate or 1)
            qty = int(rush_addon.quantity or 1)
            unit = _dec(rush_addon.unit_amount if rush_addon.unit_amount is not None else rush_addon.amount)
            rush_total = unit * qty
            rush_pay = (rush_total * rate).quantize(Decimal("0.01"))
            rush_label = _money(rush_total)
        elif _is_truthy_rush(order.is_rush_order) or _is_truthy_rush(order.client_requested_rush_order):
            # Magento/SE rush already folded into producer_payout on many rows.
            rush_label = "Included"

        misc = _dec(misc_addon.amount) if misc_addon else Decimal("0")
        if misc_addon:
            used_addon_ids.add(misc_addon.id)

        dance_songs = int(mtd.extra_songs_quantity or 0) if is_dance else 0
        dance_time = int(mtd.extra_song_editing_time_quantity or 0) if is_dance else 0
        dance_songs_pay = DANCE_EXTRA_SONG_RATE * dance_songs
        dance_time_pay = DANCE_EXTRA_TIME_RATE * dance_time

        # producer_payout is SoT for package; add rush/misc/dance if not already in it.
        # Prefer additive for rush/misc/dance extras that live on separate addon rows.
        total = base + rush_pay + misc + dance_songs_pay + dance_time_pay

        rows.append(
            {
                "completedDate": _iso_day(mtd.completed_at) or _iso_day(order.mix_end_date),
                "programName": order.school_gym_name or "",
                "category": FORM_LABELS.get(form_type, form_type),
                "subtype": "-",
                "package": order.package_type or order.package or "",
                "timeLimit": order.time_length_of_mix or "",
                "voiceoverAddon": "",
                "rushFee": rush_label or "None",
                "danceExtraSongs": str(dance_songs) if is_dance else "",
                "danceExtraSongTime": str(dance_time) if is_dance else "",
                "producerRate": _pct(order.rate_used),
                "voiceoverPayout": "",
                "rushPayout": _money(rush_pay) if rush_pay else "",
                "miscellaneousAdjustment": _signed_misc(misc) if misc else "",
                "danceExtraSongsPayout": _money(dance_songs_pay) if is_dance and dance_songs else "",
                "danceExtraSongTimePayout": _money(dance_time_pay) if is_dance and dance_time else "",
                "totalPayout": _money(total),
                "producerName": producer.name,
                "voProducer": "",
                "originalProducer": "",
                "recId": str(mtd.id),
                "rawTotalPayout": float(total),
            }
        )

    # Standalone VO / unlinked rush for this producer in the month.
    for addon in addons:
        if addon.id in used_addon_ids:
            continue
        if addon.addon_type == "misc_adjustment":
            continue
        if addon.addon_type == "rush_fee" and (addon.mtd_id or addon.order_id):
            continue  # already folded into mix row when linked

        linked_mtd = None
        if addon.mtd_id:
            linked_mtd = next((m for m in mixes if m.id == addon.mtd_id), None)
            if linked_mtd is None:
                linked_mtd = db.query(MTDRecord).filter(MTDRecord.id == addon.mtd_id).first()
        statement_day = (
            _iso_day(linked_mtd.completed_at)
            if linked_mtd and linked_mtd.completed_at
            else _iso_day(addon.created_at)
        )
        if not statement_day:
            continue
        try:
            day = date.fromisoformat(statement_day[:10])
        except ValueError:
            continue
        if day.year != year or day.month != month:
            continue
        if not day_in_ranges(day, active_ranges):
            continue

        if addon.addon_type == "voiceover":
            amount = _dec(addon.amount)
            original = ""
            if addon.original_producer_id:
                op = db.query(Producer).filter(Producer.id == addon.original_producer_id).first()
                original = op.name if op else (addon.original_producer_initials or "")
            elif addon.original_producer_initials:
                original = addon.original_producer_initials
            rows.append(
                {
                    "completedDate": statement_day,
                    "programName": (linked_mtd.order.school_gym_name if linked_mtd and linked_mtd.order else None)
                    or addon.program_name
                    or "",
                    "category": FORM_LABELS.get(
                        (linked_mtd.order.form_type if linked_mtd and linked_mtd.order else None) or "",
                        addon.category or "Voiceover",
                    ),
                    "subtype": "Voiceover Add-on",
                    "package": "",
                    "timeLimit": "",
                    "voiceoverAddon": _money(amount),
                    "rushFee": "",
                    "danceExtraSongs": "",
                    "danceExtraSongTime": "",
                    "producerRate": "VO",
                    "voiceoverPayout": _money(amount),
                    "rushPayout": "",
                    "miscellaneousAdjustment": "",
                    "danceExtraSongsPayout": "",
                    "danceExtraSongTimePayout": "",
                    "totalPayout": _money(amount),
                    "producerName": producer.name,
                    "voProducer": producer.name,
                    "originalProducer": original,
                    "recId": str(addon.id),
                    "rawTotalPayout": float(amount),
                }
            )
        elif addon.addon_type == "rush_fee":
            rate = _dec(
                addon.compensation_rate
                if addon.compensation_rate is not None
                else producer.rush_fee_rate or 1
            )
            qty = int(addon.quantity or 1)
            unit = _dec(addon.unit_amount if addon.unit_amount is not None else addon.amount)
            rush_total = unit * qty
            rush_pay = (rush_total * rate).quantize(Decimal("0.01"))
            rows.append(
                {
                    "completedDate": statement_day,
                    "programName": addon.program_name or "",
                    "category": addon.category or "Rush Fee",
                    "subtype": "Rush Fee Add-on",
                    "package": "",
                    "timeLimit": "",
                    "voiceoverAddon": "",
                    "rushFee": _money(rush_total),
                    "danceExtraSongs": "",
                    "danceExtraSongTime": "",
                    "producerRate": "",
                    "voiceoverPayout": "",
                    "rushPayout": _money(rush_pay),
                    "miscellaneousAdjustment": "",
                    "danceExtraSongsPayout": "",
                    "danceExtraSongTimePayout": "",
                    "totalPayout": _money(rush_pay),
                    "producerName": producer.name,
                    "voProducer": "",
                    "originalProducer": "",
                    "recId": str(addon.id),
                    "rawTotalPayout": float(rush_pay),
                }
            )

    rows.sort(key=lambda r: (r.get("completedDate") or "", r.get("programName") or ""))
    return rows


def teaser_rows(rows: list[dict[str, Any]], cap: int = TEASER_CAP) -> list[dict[str, Any]]:
    return [
        {
            "completedDate": r.get("completedDate") or "",
            "programName": r.get("programName") or "",
            "category": r.get("category") or "",
            "package": r.get("package") or "",
            "totalPayout": r.get("totalPayout") or "",
            "recId": r.get("recId") or "",
            "rawTotalPayout": r.get("rawTotalPayout") or 0,
        }
        for r in rows[:cap]
    ]
