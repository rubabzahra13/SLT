"""The 1-year statement can include mixes already marked paid."""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

from app.api.payroll_addons import _payroll_linked_filter
from app.api.send_data import _payroll_send_filter
from app.models.mtd_record import MTDRecord
from app.models.payroll_addon import PayrollAddon


@compiles(JSONB, "sqlite")
def _jsonb_as_json(type_, compiler, **kw):
    return "JSON"


@compiles(UUID, "sqlite")
def _uuid_as_text(type_, compiler, **kw):
    return "CHAR(32)"


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:")
    for model in (MTDRecord, PayrollAddon):
        model.__table__.create(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def _mix(db, completed: str, paid: bool):
    mix = MTDRecord(
        id=uuid.uuid4(),
        order_id=uuid.uuid4(),
        status="completed",
        in_payroll=True,
        completed_at=datetime.fromisoformat(completed).replace(tzinfo=timezone.utc),
        paid_at=datetime(2026, 12, 1, tzinfo=timezone.utc) if paid else None,
    )
    db.add(mix)
    db.commit()
    return mix.id


def _ids(db, include_paid, since=date(2026, 1, 1)):
    query = db.query(MTDRecord.id).filter(_payroll_send_filter(include_paid, since))
    return [row.id for row in query]


def test_unpaid_only_leaves_paid_mixes_out(db):
    unpaid = _mix(db, "2026-03-01T10:00:00", paid=False)
    _mix(db, "2026-03-02T10:00:00", paid=True)

    assert _ids(db, include_paid=False) == [unpaid]


def test_include_paid_adds_this_years_paid_mixes_once_each(db):
    unpaid = _mix(db, "2026-03-01T10:00:00", paid=False)
    old_unpaid = _mix(db, "2024-03-01T10:00:00", paid=False)
    paid = _mix(db, "2026-03-02T10:00:00", paid=True)
    _mix(db, "2025-03-02T10:00:00", paid=True)

    found = _ids(db, include_paid=True)

    # Unpaid rows are left to the page's period filter, as before.
    assert sorted(found) == sorted([unpaid, old_unpaid, paid])


def test_paid_linked_fees_follow_paid_mixes_completed_in_range(db):
    paid = _mix(db, "2026-03-02T10:00:00", paid=True)
    unpaid = _mix(db, "2026-03-01T10:00:00", paid=False)
    old = _mix(db, "2025-03-02T10:00:00", paid=True)
    for mix_id in (paid, unpaid, old):
        db.add(
            PayrollAddon(
                id=uuid.uuid4(), program_name="Gym", category="Cheer",
                addon_type="rush_fee", amount=20, rate_source="predefined",
                mtd_id=mix_id,
            )
        )
    db.commit()

    clause = _payroll_linked_filter(
        db, unpaid_only=False, paid_only=True, completed_since=date(2026, 1, 1)
    )

    assert [a.mtd_id for a in db.query(PayrollAddon).filter(clause)] == [paid]
