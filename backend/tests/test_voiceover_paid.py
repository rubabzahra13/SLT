"""Paid voiceovers leave the working lists and move to the archive."""
from __future__ import annotations

import uuid

import pytest
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker

from app.api.payroll_addons import list_payroll_addons, mark_voiceovers_paid
from app.models.payroll_addon import PayrollAddon
from app.models.statement_file import StatementChangeLog, StatementMonthFile
from app.schemas.payroll_addon import VoiceoverMarkPaid


@compiles(JSONB, "sqlite")
def _jsonb_as_json(type_, compiler, **kw):
    return "JSON"


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:")
    for model in (PayrollAddon, StatementChangeLog):
        model.__table__.create(engine)
    StatementMonthFile.metadata.create_all(engine, tables=[StatementMonthFile.__table__])
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def _addon(db, addon_type="voiceover"):
    addon = PayrollAddon(
        id=uuid.uuid4(), program_name="Gym", category="Cheer",
        addon_type=addon_type, amount=20, rate_source="predefined",
    )
    db.add(addon)
    db.commit()
    return addon


def _list(db, paid):
    page = list_payroll_addons(
        addon_type=None, scope=None, mtd_ids=None, since_days=None,
        paid=paid, page_size=50, page_token=None, db=db, _=None,
    )
    return {a.id for a in page.payroll_addons}


def test_mark_paid_moves_voiceovers_only(db):
    vo, other, rush = _addon(db), _addon(db), _addon(db, "rush_fee")

    mark_voiceovers_paid(VoiceoverMarkPaid(ids=[vo.id, rush.id]), db=db, _=None)

    assert _list(db, paid=False) == {other.id, rush.id}
    assert _list(db, paid=True) == {vo.id}
    first = db.get(PayrollAddon, vo.id).paid_at
    mark_voiceovers_paid(VoiceoverMarkPaid(ids=[vo.id]), db=db, _=None)
    assert db.get(PayrollAddon, vo.id).paid_at == first
