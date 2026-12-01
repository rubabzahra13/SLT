"""Seed ~5000 Magento-form VIROC rows for CSV / filter / sort load testing.

Targets Orders → School/All Star Cheer → School Cheer → VIROC
(`form_type=school-all-star-cheer`, `cheer_form_subtype=school-cheer-viroc-yes`).
Note: VIROC is a School Cheer subtype, not nested under All Star Cheer.

Idempotent: deletes prior rows with magento_result_id prefix `csv-load-viroc-`
then re-inserts. Marked clearly as load-test data via school_gym_name prefix
`CSVLOAD VIROC`.

Large inserts via the Supabase pooler can be slow; for 5k+ prefer SQL
`generate_series` / MCP execute_sql. This script is fine for smaller counts
and purge/reseed locally.

Usage:
  cd backend && ./venv/bin/python scripts/seed_viroc_csv_load.py
  ./venv/bin/python scripts/seed_viroc_csv_load.py --count 5000
  ./venv/bin/python scripts/seed_viroc_csv_load.py --purge-only

Purge only (SQL):
  DELETE FROM orders WHERE magento_result_id LIKE 'csv-load-viroc-%';
"""
from __future__ import annotations

import argparse
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Optional

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import delete

from app.core.database import SessionLocal
from app.models.order import Order
from app.seed.ids import seed_uuid

RESULT_ID_PREFIX = "csv-load-viroc-"
SCHOOL_PREFIX = "CSVLOAD VIROC"

# Magento SoftSelect labels (match real Form 2 / Form 14 ingest).
PACKAGE_TYPES = [
    "Silver Package",
    "Gold Package",
    "Platinum Package",
    "Titanium Package",
    "Rally Mix (without 8 count sheets)",
]
MIX_LENGTHS = ["1:00", "1:30", "1:45", "2:15", "2:30"]
AFFILIATES = [
    "Power Music",
    "Unleash the Beats",
    "Power Music & Unleash the Beats Covers (can not be used for a Titanium Package)",
    "100% Original Custom Music (Titanium Package Only)",
    "Non compliant",
]
REQUESTED_EDITORS = [
    "First Available",
    "Mark",
    "Mark Maynor",
    "Anne Jacobs",
    "Brent Vincent",
    "Casey Marlow",
    "Chris Chawi",
    "Joe Bell",
    "Joel Piedt",
    "John Peters",
    "Josh Munnell",
    "Justin Delgado",
    "Matt Sturgis",
    "Max Thompson",
    "Nate Cryns",
    "Rory Fowler",
    "Steve Stettler",
    "Steven Vento",
]
PRODUCERS = [
    ("Anne Jacobs", "6b8a2839-1e58-47dd-aefa-e84a8efc3c56"),
    ("Brent Vincent", "479bd7eb-5802-4817-99d8-e89622da7eb5"),
    ("Casey Marlow", "e6911b7c-9429-489f-a42d-dbe719aa4a74"),
    ("Chris Chawi", "2bcb2036-6230-4fa0-b1a4-88effcfdf6d1"),
    ("Joe Bell", "c6472264-5838-439a-84de-5ad206385cad"),
    ("Joel Piedt", "adba5919-76b7-4cf8-8e9d-c9cde7d0e14d"),
    ("John Peters", "d715b40a-e593-4817-880f-4737b82deb87"),
    ("Josh Munnell", "b2b1f2ca-76ed-4c00-a7e3-0be19477d1e4"),
    ("Justin Delgado", "0491d434-2ae3-455c-9e75-06aa3920a53f"),
    ("Mark Maynor", "e217970a-07d7-4329-bb8e-46d508ed25aa"),
    ("Matt Sturgis", "69edff51-400e-4c4d-8d29-46a56445ab4e"),
    ("Max Thompson", "fff768fd-2198-43bb-9feb-178fca74b5ec"),
    ("Nate Cryns", "74d76e51-e719-4ac9-bc90-5efd82a8641d"),
    ("Rory Fowler", "4c84eaf2-9f47-44d0-9346-084402e5993d"),
    ("Steve Stettler", "0be8622b-4e45-4ade-86c7-4d65fcbf1265"),
    ("Steven Vento", "2b18dc96-f9a1-40c1-9403-7768ea6aac52"),
]
SCHOOLS = [
    ("Lincoln High", "Lions"),
    ("Oakridge Academy", "Eagles"),
    ("Westlake High", "Wolverines"),
    ("Valley View High", "Panthers"),
    ("Heritage High", "Patriots"),
    ("Central High", "Bears"),
    ("Ridgeview High", "Rams"),
    ("Pine Creek High", "Falcons"),
    ("Eastland High", "Cougars"),
    ("Summit High", "Skyhawks"),
    ("Northside Prep", "Mustangs"),
    ("Southshore High", "Sharks"),
    ("Cedar Ridge", "Hawks"),
    ("Maple Grove", "Tigers"),
    ("Riverdale High", "Bulldogs"),
]
DIVISIONS = [
    "Small Varsity",
    "Medium Varsity",
    "Large Varsity",
    "Super Varsity",
    "Junior Varsity",
    "large varsity coed advanced",
]
CITIES = [
    ("Austin", "TX", "78701"),
    ("Dallas", "TX", "75001"),
    ("Houston", "TX", "77002"),
    ("Atlanta", "GA", "30301"),
    ("Orlando", "FL", "32801"),
    ("Columbus", "OH", "43215"),
    ("Nashville", "TN", "37203"),
]
HOW_FOUND = [
    "Return Customer",
    "Varsity Representative",
    "Word of Mouth",
    "Instagram",
    "Social Media",
    "Google Search",
]
PRICES = {
    "Silver Package": Decimal("450.00"),
    "Gold Package": Decimal("700.00"),
    "Platinum Package": Decimal("1200.00"),
    "Titanium Package": Decimal("2800.00"),
    "Rally Mix (without 8 count sheets)": Decimal("350.00"),
}


def _purge(db) -> int:
    result = db.execute(
        delete(Order).where(Order.magento_result_id.like(f"{RESULT_ID_PREFIX}%"))
    )
    return int(result.rowcount or 0)


def _build_row(i: int, now: datetime) -> dict[str, Any]:
    # 1-based index for human-readable ids / names.
    n = i + 1
    school, mascot = SCHOOLS[i % len(SCHOOLS)]
    package_type: Optional[str] = PACKAGE_TYPES[i % len(PACKAGE_TYPES)]
    mix_len: Optional[str] = MIX_LENGTHS[i % len(MIX_LENGTHS)]
    affiliate = AFFILIATES[i % len(AFFILIATES)]
    requested = REQUESTED_EDITORS[i % len(REQUESTED_EDITORS)]
    city, state, zip_code = CITIES[i % len(CITIES)]
    division = DIVISIONS[i % len(DIVISIONS)]
    coed = "Coed" if i % 2 == 0 else "All-Girl"
    split = "Split" if i % 3 != 0 else "No Split"
    form_id = "14" if i % 2 == 0 else "2"
    price = PRICES[package_type] if package_type else Decimal("0.00")

    # Spread created_at across ~120 days for date filters / newest-oldest sort.
    created = now - timedelta(days=(i % 120), hours=(i % 24), minutes=(i % 60))

    # Assignment buckets for board range filters (~40% unassigned, ~40% assigned,
    # ~10% reassigned, ~10% incomplete / waiting-for-data).
    bucket = i % 10
    assigned_producer: Optional[str] = None
    assigned_producer_id: Optional[uuid.UUID] = None
    is_reassigned = False
    status = "new"
    package_for_row: Optional[str] = package_type
    songs: Optional[str] = f"Hype intro, fight song cut, stunt hit {n}"
    notes: Optional[str] = f"CSV load VIROC notes #{n}. Clean transitions."
    eight_count: Optional[str] = "Yes" if i % 4 != 0 else "No"
    needs_attention = False

    if bucket < 4:
        # not_assigned
        pass
    elif bucket < 8:
        prod_name, prod_id = PRODUCERS[i % len(PRODUCERS)]
        assigned_producer = prod_name
        assigned_producer_id = uuid.UUID(prod_id)
        status = "in_progress" if bucket % 2 == 0 else "new"
    elif bucket == 8:
        prod_name, prod_id = PRODUCERS[i % len(PRODUCERS)]
        assigned_producer = prod_name
        assigned_producer_id = uuid.UUID(prod_id)
        is_reassigned = True
        status = "in_progress"
    else:
        # waiting_for_data style: empty package / songs / notes for filter tests
        package_for_row = None
        package_type = None
        mix_len = None
        songs = None
        notes = None
        eight_count = None
        price = Decimal("0.00")
        needs_attention = i % 2 == 0

    coach = f"Coach Load {n}"
    result_id = f"{RESULT_ID_PREFIX}{n:05d}"
    legacy_key = f"csv-load-viroc-{n:05d}"

    return {
        "id": seed_uuid("order", legacy_key),
        "form_type": "school-all-star-cheer",
        "cheer_form_subtype": "school-cheer-viroc-yes",
        "varsity_viroc_customer": "Yes",
        "magento_form_id": form_id,
        "magento_result_id": result_id,
        "is_manual_entry": False,
        "school_gym_name": f"{SCHOOL_PREFIX} {n:05d} {school}",
        "school_gym_billing_address": f"{100 + (n % 900)} Varsity Blvd",
        "school_gym_billing_address_line_2": f"Suite {(n % 40) + 1}",
        "city": city,
        "state_province": state,
        "zip_postal_code": zip_code,
        "country": "United States",
        "mascot": mascot,
        "division": division,
        "team_coed_all_girl": coed,
        "colors": "navy, gold, white" if i % 2 == 0 else "black & red",
        "number_of_copies": str((i % 5) + 1),
        "coach_name": coach,
        "coach_phone": f"555-{1000 + (n % 9000):04d}",
        "coach_email": f"csvload.viroc{n}@example.com",
        "billing_person_name": f"Billing Admin {n}",
        "billing_person_email": f"billing.viroc{n}@school.edu",
        "choreographer_name": f"Choreo VIROC {n}",
        "choreographer_email": f"choreo.viroc{n}@varsity.com",
        "requested_editor": requested,
        "editor_initials": "FA" if requested == "First Available" else None,
        "package_type": package_type,
        "time_length_of_mix": mix_len if package_type else None,
        "package": package_for_row,
        "split_or_no_split": split,
        "music_affiliate": affiliate,
        "sending_eight_count_sheets": eight_count,
        "song_list_suggestions": songs,
        "routine_notes": notes,
        "coupon_code": f"VIROC{n % 97}" if i % 3 == 0 else None,
        "how_did_you_find_out": HOW_FOUND[i % len(HOW_FOUND)],
        "customer_name": coach,
        "contact_name": coach,
        "assigned_producer": assigned_producer,
        "assigned_producer_id": assigned_producer_id,
        "is_reassigned": is_reassigned,
        "status": status,
        "price": price,
        "price_compliance": "compliant" if package_type else None,
        "needs_attention": needs_attention,
        "is_past_order": False,
        "suppress_manual_form_merge": False,
        "final_customer_price_overridden": False,
        "created_at": created,
        "updated_at": created,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed VIROC Magento rows for CSV load tests")
    parser.add_argument("--count", type=int, default=5000, help="Number of rows to insert")
    parser.add_argument(
        "--purge-only",
        action="store_true",
        help="Only delete prior csv-load-viroc-* rows",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=500,
        help="bulk_insert_mappings batch size",
    )
    args = parser.parse_args()

    if args.count < 1 and not args.purge_only:
        raise SystemExit("--count must be >= 1")

    db = SessionLocal()
    try:
        purged = _purge(db)
        db.commit()
        print(f"Purged {purged} prior {RESULT_ID_PREFIX}* row(s).")
        if args.purge_only:
            return

        now = datetime.now(timezone.utc)
        rows = [_build_row(i, now) for i in range(args.count)]
        inserted = 0
        for start in range(0, len(rows), args.batch_size):
            chunk = rows[start : start + args.batch_size]
            db.bulk_insert_mappings(Order, chunk)
            db.commit()
            inserted += len(chunk)
            print(f"Inserted {inserted}/{args.count}…")

        remaining = (
            db.query(Order)
            .filter(Order.cheer_form_subtype == "school-cheer-viroc-yes")
            .count()
        )
        load_count = (
            db.query(Order)
            .filter(Order.magento_result_id.like(f"{RESULT_ID_PREFIX}%"))
            .count()
        )
        print(
            f"Done. Inserted {inserted} Magento VIROC load rows. "
            f"csv-load count={load_count}, total VIROC subtype={remaining}."
        )
        print(
            "Board path: School/All Star Cheer → School Cheer → VIROC "
            "(cheer_form_subtype=school-cheer-viroc-yes)."
        )
        print(
            "Note: GET /api/orders/export.csv hard-caps at 5000 rows "
            "(_EXPORT_ROW_CAP)."
        )
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
