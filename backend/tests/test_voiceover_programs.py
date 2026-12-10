"""Add voiceover program list: every active order, never the Payroll Archive."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401
from app.models.base import Base
from app.models.mtd_record import MTDRecord
from app.models.order import Order
from app.services.voiceover_programs import list_program_names, match_program


@compiles(JSONB, "sqlite")
def _jsonb_as_json(type_, compiler, **kw):
    return "JSON"


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def _order(db, name, *, status="new", form_type="school-all-star-cheer", mtd=None, **extra):
    order = Order(
        id=uuid.uuid4(),
        form_type=form_type,
        school_gym_name=name,
        customer_name="Coach",
        contact_name="Coach",
        package="Standard",
        status=status,
        **extra,
    )
    db.add(order)
    row = None
    if mtd is not None:
        row = MTDRecord(id=uuid.uuid4(), order_id=order.id, **mtd)
        db.add(row)
    db.commit()
    return order, row


def test_lists_orders_mtd_and_payroll_but_not_archive(db):
    _order(db, "New Gym")
    _order(db, "Board School", status="in_mtd", mtd={"in_mtd": True})
    _order(
        db,
        "Payroll Dance",
        status="completed",
        form_type="school-all-star-dance",
        mtd={"in_mtd": False, "in_payroll": True},
    )
    _order(
        db,
        "Archived High",
        status="completed",
        mtd={"in_payroll": True, "paid_at": datetime.now(timezone.utc)},
    )
    _order(db, "Finished Elsewhere", status="completed")
    _order(db, "Past Gym", is_past_order=True)

    assert list_program_names(db) == ["Board School", "New Gym", "Payroll Dance"]


def test_dedupes_and_follows_new_orders(db):
    _order(db, "Elite Cheer")
    _order(db, "  elite  CHEER ")
    assert len(list_program_names(db)) == 1
    _order(db, "Added Later")
    assert "Added Later" in list_program_names(db)


def test_archived_name_stays_while_another_order_is_active(db):
    _order(db, "Repeat Gym", mtd={"in_payroll": True, "paid_at": datetime.now(timezone.utc)})
    assert list_program_names(db) == []
    _order(db, "Repeat Gym")
    assert list_program_names(db) == ["Repeat Gym"]


def test_match_prefers_payroll_row_and_respects_form(db):
    _order(db, "Match Gym", team_name="Newer order only")
    on_payroll, row = _order(
        db, "Match Gym", status="completed", team_name="Seniors", mtd={"in_payroll": True}
    )

    link = match_program(db, "match gym", form_type="school-all-star-cheer")
    assert link["order_id"] == str(on_payroll.id)
    assert link["mtd_id"] == str(row.id)
    assert link["team_name"] == "Seniors"
    assert match_program(db, "match gym", form_type="school-all-star-dance")["order_id"] is None


def test_empty_name_falls_back_to_merged_form(db):
    form, _ = _order(db, "From The Form", merged_into_manual_order_id=None, status="completed")
    _order(db, "", merged_form_order_id=str(form.id))
    assert list_program_names(db) == ["From The Form"]
