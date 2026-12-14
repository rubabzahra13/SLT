"""Mark all as paid saves every mix in one go, or none of them."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

from app.api.mtd import MtdMarkPaidRequest, mark_mtd_records_paid
from app.models.mtd_record import MTDRecord
from app.models.order import Order
from app.models.producer import Producer
from app.models.statement_file import StatementChangeLog, StatementMonthFile


@compiles(JSONB, "sqlite")
def _jsonb_as_json(type_, compiler, **kw):
    return "JSON"


@compiles(UUID, "sqlite")
def _uuid_as_text(type_, compiler, **kw):
    return "CHAR(32)"


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:")
    for model in (Producer, Order, MTDRecord, StatementChangeLog, StatementMonthFile):
        model.__table__.create(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def _mix(db, paid_at=None):
    order = Order(id=uuid.uuid4(), status="completed")
    mix = MTDRecord(
        id=uuid.uuid4(), order_id=order.id, status="completed", in_payroll=True,
        completed_at=datetime(2026, 11, 5, tzinfo=timezone.utc), paid_at=paid_at,
    )
    db.add_all([order, mix])
    db.commit()
    return mix.id


def _paid_at(db, mix_id):
    db.expire_all()
    return db.get(MTDRecord, mix_id).paid_at


def test_marks_many_at_once_and_reports_missing_ids(db):
    ids = [_mix(db) for _ in range(250)]

    result = mark_mtd_records_paid(
        MtdMarkPaidRequest(ids=[str(i) for i in ids] + [str(uuid.uuid4())]),
        db=db, _=None,
    )

    assert (result.paid, result.missing) == (250, 1)
    assert all(_paid_at(db, i) for i in ids)


def test_already_paid_mix_keeps_its_date(db):
    first = datetime(2026, 10, 1)
    done, due = _mix(db, paid_at=first), _mix(db)

    mark_mtd_records_paid(
        MtdMarkPaidRequest(ids=[str(done), str(due)]), db=db, _=None
    )

    assert _paid_at(db, done).replace(tzinfo=None) == first
    assert _paid_at(db, due) is not None


def test_nothing_is_saved_when_the_request_fails(db, monkeypatch):
    ids = [_mix(db), _mix(db)]

    def boom():
        raise RuntimeError("connection lost")

    monkeypatch.setattr(db, "commit", boom)
    with pytest.raises(RuntimeError):
        mark_mtd_records_paid(
            MtdMarkPaidRequest(ids=[str(i) for i in ids]), db=db, _=None
        )
    db.rollback()

    assert [_paid_at(db, i) for i in ids] == [None, None]
