#!/usr/bin/env python3
"""Bulk test data for Send Statements and Send Schedule, dated 10 December 2026.

    python scripts/seed_bulk_send_test.py            # add the rows
    python scripts/seed_bulk_send_test.py --remove   # take them out again
    python scripts/seed_bulk_send_test.py --more-schedule   # top Send Schedule up to ~10,000

Every row is marked "[bulk]" in its program name; nothing else is touched.
Run from backend/ with DATABASE_URL set and PYTHONPATH=.
"""
from __future__ import annotations

import sys
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import func, insert

from app.core.database import SessionLocal
from app.models.mtd_record import MTDRecord
from app.models.order import Order
from app.models.payroll_addon import PayrollAddon
from app.models.producer import Producer

MARK = "[bulk]"
PAYROLL_TOTAL = 10_000  # unpaid rows after seeding, existing ones included
SCHEDULE_MTD = 2_000
SCHEDULE_ASSIGNED = 600
VOICEOVERS = 200
HEAVY_PRODUCER = "Casey Marlow"
HEAVY_PAYROLL = 5_000
HEAVY_SCHEDULE_MTD = 800

DAY = "2026-12-10"
PAYROLL_AT = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
# Schedule rows are newer, so they stay inside the portal's newest-first limits.
SCHEDULE_AT = datetime(2026, 12, 10, 16, 0, tzinfo=timezone.utc)

SHAPES = [
    # form_type, cheer subtype, dance subtype, section, package, length
    ("school-all-star-cheer", "all-star-cheer", None, "CHEERLEADING MUSIC", "Silver Package", "1:30"),
    ("school-all-star-dance", None, "school-dance", "DANCE MUSIC", "Dance Plus (6-8 songs) $575", "1:50"),
    ("marching-band", None, None, "CHEERLEADING MUSIC", "Band Chant ($600.00)", "0:30"),
]
AFFILIATES = ["Power Music Covers", "Songs for Cheer", "New Level Music",
              "Power Music Covers\nUnleash the Beats Covers", None]
LONG = "Saint Bartholomew's Preparatory Academy of Performing Arts & Athletics"


def shares(producers, total, heavy_count):
    """One producer holds `heavy_count`; the rest are spread evenly."""
    heavy = next(p for p in producers if p.name == HEAVY_PRODUCER)
    others = [p for p in producers if p is not heavy]
    return [heavy] * heavy_count + [others[i % len(others)] for i in range(total - heavy_count)]


def build_order(i, producer, status, created):
    form, cheer, dance, _, package, length = SHAPES[i % len(SHAPES)]
    name = f"{MARK} {LONG if i % 97 == 0 else 'Program'} {i:05d}"
    return {
        "id": uuid.uuid4(),
        "form_type": form,
        "cheer_form_subtype": cheer,
        "dance_form_subtype": dance,
        "school_gym_name": name,
        "contact_name": None if i % 53 == 0 else f"Coach O'Brien {i % 400}",
        "coach_name": None if i % 53 == 0 else f"Coach O'Brien {i % 400}",
        "package": package,
        "package_type": package,
        "time_length_of_mix": None if i % 41 == 0 else length,
        "music_affiliate": AFFILIATES[i % len(AFFILIATES)],
        "assigned_producer": producer.initials,
        "assigned_producer_id": producer.id,
        "mix_start_date": DAY,
        "mix_end_date": "2026-12-12",
        "status": status,
        "price": Decimal("600.00"),
        "final_customer_price": Decimal("600.00"),
        "producer_payout": Decimal("300.00"),
        "rate_used": Decimal("0.5000"),
        "is_manual_entry": True,
        "created_at": created,
        "updated_at": created,
    }


def build_mtd(i, order, payroll):
    created = order["created_at"]
    return {
        "id": uuid.uuid4(),
        "order_id": order["id"],
        "section": SHAPES[i % len(SHAPES)][3],
        "price": Decimal("600.00"),
        "final_customer_price": Decimal("600.00"),
        "price_compliance": "compliant",
        "invoice": "" if i % 29 == 0 else f"BULK-{i:05d}",
        "status": "completed" if payroll else "active",
        "record_status": "Completed" if payroll else "Ongoing",
        "in_mtd": True,
        "in_payroll": payroll,
        "completed_at": created if payroll else None,
        "created_at": created,
        "updated_at": created,
    }


def bulk_orders(db):
    return db.query(Order.id).filter(Order.school_gym_name.like(f"{MARK}%"))


def counts(db):
    unpaid = db.query(func.count(MTDRecord.id)).filter(
        MTDRecord.in_payroll.is_(True), MTDRecord.paid_at.is_(None))
    return {
        "orders": db.query(func.count(Order.id)).scalar(),
        "mtd_records": db.query(func.count(MTDRecord.id)).scalar(),
        "unpaid_payroll": unpaid.scalar(),
        "payroll_addons": db.query(func.count(PayrollAddon.id)).scalar(),
    }


def remove(db):
    ids = bulk_orders(db).scalar_subquery()
    db.query(PayrollAddon).filter(PayrollAddon.program_name.like(f"{MARK}%")).delete(synchronize_session=False)
    db.query(MTDRecord).filter(MTDRecord.order_id.in_(ids)).delete(synchronize_session=False)
    db.query(Order).filter(Order.school_gym_name.like(f"{MARK}%")).delete(synchronize_session=False)


def seed(db):
    if bulk_orders(db).first():
        raise SystemExit("Bulk rows already exist. Run with --remove first.")
    producers = db.query(Producer).order_by(Producer.name).all()
    payroll_count = PAYROLL_TOTAL - counts(db)["unpaid_payroll"]

    orders, records = [], []
    for i, producer in enumerate(shares(producers, payroll_count, HEAVY_PAYROLL)):
        order = build_order(i, producer, "completed", PAYROLL_AT + timedelta(milliseconds=i))
        orders.append(order)
        records.append(build_mtd(i, order, payroll=True))
    for n, producer in enumerate(shares(producers, SCHEDULE_MTD, HEAVY_SCHEDULE_MTD)):
        i = payroll_count + n
        order = build_order(i, producer, "in_mtd", SCHEDULE_AT + timedelta(milliseconds=n))
        orders.append(order)
        records.append(build_mtd(i, order, payroll=False))
    for n in range(SCHEDULE_ASSIGNED):
        i = payroll_count + SCHEDULE_MTD + n
        orders.append(build_order(i, producers[n % len(producers)], "new",
                                  SCHEDULE_AT + timedelta(hours=1, milliseconds=n)))

    voiceovers = []
    for n in range(VOICEOVERS):
        producer = producers[n % len(producers)]
        voiceovers.append({
            "id": uuid.uuid4(),
            "program_name": f"{MARK} VO School {n:03d}",
            "category": "School Cheer",
            "addon_type": "voiceover",
            "amount": Decimal("50.00"),
            "producer_id": producer.id,
            "producer_initials": producer.initials,
            "created_at": PAYROLL_AT + timedelta(seconds=n),
        })

    for model, rows in ((Order, orders), (MTDRecord, records), (PayrollAddon, voiceovers)):
        for start in range(0, len(rows), 1000):
            db.execute(insert(model.__table__), rows[start:start + 1000])
            print(f"  {model.__tablename__}: {min(start + 1000, len(rows))}/{len(rows)}", flush=True)


SCHEDULE_TARGET = 10_000
MORE_ASSIGNED_SHARE = 0.2  # of the extra rows: Orders-tab mixes, the rest MTD


def seed_more_schedule(db):
    """Add open mixes (MTD and Orders tab) until Send Schedule has ~10,000."""
    producers = db.query(Producer).order_by(Producer.name).all()
    offset = db.query(func.count(Order.id)).filter(Order.school_gym_name.like(f"{MARK}%")).scalar()
    open_mtd = db.query(func.count(MTDRecord.id)).filter(
        MTDRecord.in_mtd.is_(True), MTDRecord.in_payroll.is_(False),
        MTDRecord.status != "completed").scalar()
    missing = SCHEDULE_TARGET - open_mtd - SCHEDULE_ASSIGNED
    if missing <= 0:
        raise SystemExit("Send Schedule already has about 10,000 rows.")
    assigned = int(missing * MORE_ASSIGNED_SHARE)
    mtd_count = missing - assigned
    orders, records = [], []
    later = SCHEDULE_AT + timedelta(hours=2)
    for n, producer in enumerate(shares(producers, mtd_count, mtd_count // 2)):
        i = offset + n
        order = build_order(i, producer, "in_mtd", later + timedelta(milliseconds=n))
        orders.append(order)
        records.append(build_mtd(i, order, payroll=False))
    for n in range(assigned):
        i = offset + mtd_count + n
        orders.append(build_order(i, producers[n % len(producers)], "new",
                                  later + timedelta(hours=1, milliseconds=n)))
    for model, rows in ((Order, orders), (MTDRecord, records)):
        for start in range(0, len(rows), 1000):
            db.execute(insert(model.__table__), rows[start:start + 1000])
            print(f"  {model.__tablename__}: {min(start + 1000, len(rows))}/{len(rows)}", flush=True)


def main():
    db = SessionLocal()
    try:
        print("before:", counts(db))
        if "--remove" in sys.argv:
            remove(db)
        elif "--more-schedule" in sys.argv:
            seed_more_schedule(db)
        else:
            seed(db)
        db.commit()
        print("after: ", counts(db))
    finally:
        db.close()


if __name__ == "__main__":
    main()
