"""Cron sync: catch-up window, import date, auth, and checkbox flagging."""

import json
from datetime import date, datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.api.magento_cron import magento_cron, require_cron_secret
from app.core.config import settings
from app.models.base import Base
from app.models.order import Order
from app.services import magento_orders, magento_sync

IMPORT_AFTER = date(2026, 11, 1)


def result(result_id, created_at="2026-11-02 10:00:00", affiliate=None, form_id=1, field="21"):
    fields = [{"field_id": field, "value": affiliate}] if affiliate else []
    return {"result_id": result_id, "form_id": form_id, "created_at": created_at, "fields": fields}


@pytest.fixture
def sessions(monkeypatch):
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine)
    monkeypatch.setattr(magento_sync, "SessionLocal", factory)
    monkeypatch.setattr(settings, "MAGENTO_IMPORT_AFTER", IMPORT_AFTER.isoformat())
    monkeypatch.setattr(settings, "MAGENTO_POLL_FORM_IDS", "1")
    return factory


def fake_fetch(monkeypatch, rows):
    asked = []

    def fetch(form_id, timeout=120, since=None):
        asked.append(since)
        if isinstance(rows, Exception):
            raise rows
        return rows

    monkeypatch.setattr(magento_orders, "fetch_form_results", fetch)
    return asked


def test_window_overlaps_by_one_day_and_respects_import_date():
    assert magento_sync.window_start(IMPORT_AFTER, None) == IMPORT_AFTER
    last = datetime(2026, 11, 20, 0, 5, tzinfo=timezone.utc)
    assert magento_sync.window_start(IMPORT_AFTER, last) == date(2026, 11, 19)
    assert magento_sync.window_start(date(2026, 11, 20), last) == date(2026, 11, 20)


def test_sync_imports_from_date_then_catches_up_without_duplicates(sessions, monkeypatch):
    asked = fake_fetch(
        monkeypatch,
        [result("1", "2026-10-31 23:59:59"), result("2", "2026-11-01 00:00:00")],
    )
    first = magento_sync.run_sync()
    assert first["created"] == 1  # midnight of the import date is included
    second = magento_sync.run_sync()
    assert second["created"] == 0
    assert second["forms"]["1"]["skipped_duplicate"] == 1
    today = datetime.now(timezone.utc).date()
    assert asked == [IMPORT_AFTER, today - timedelta(days=1)]


def test_failed_fetch_keeps_watermark(sessions, monkeypatch):
    asked = fake_fetch(monkeypatch, RuntimeError("HTTP 503"))
    assert magento_sync.run_sync()["ok"] is False
    magento_sync.run_sync()
    assert asked == [IMPORT_AFTER, IMPORT_AFTER]


def test_changing_import_date_restarts_from_new_date(sessions, monkeypatch):
    asked = fake_fetch(monkeypatch, [])
    magento_sync.run_sync()
    monkeypatch.setattr(settings, "MAGENTO_IMPORT_AFTER", "2026-09-01")
    magento_sync.run_sync()
    assert asked[-1] == date(2026, 9, 1)


def test_cron_route_needs_secret_and_import_date(sessions, monkeypatch):
    fake_fetch(monkeypatch, [result("9")])
    monkeypatch.setattr(settings, "CRON_SECRET", "")
    with pytest.raises(HTTPException) as unset:
        require_cron_secret("Bearer anything")
    assert unset.value.status_code == 503
    monkeypatch.setattr(settings, "CRON_SECRET", "s3cret")
    for header in (None, "Bearer wrong"):
        with pytest.raises(HTTPException) as bad:
            require_cron_secret(header)
        assert bad.value.status_code == 401
    require_cron_secret("Bearer s3cret")

    dry = magento_cron(dry_run=True, _=None)
    assert json.loads(dry.body)["forms"]["1"] == {"fetched": 1}
    assert sessions().query(Order).count() == 0
    monkeypatch.setattr(settings, "MAGENTO_IMPORT_AFTER", "")
    with pytest.raises(HTTPException) as no_date:
        magento_cron(dry_run=False, _=None)
    assert no_date.value.status_code == 503


@pytest.mark.parametrize(
    "form_id,field,value,flagged",
    [
        (1, "21", "Songs for Cheer", False),
        (1, "21", "Songs for Cheer\nNon compliant", True),
        (4, "97", "Power Music Covers\nUnleash the Beats Covers", False),
        (4, "97", "Power Music Covers\nNon compliant", True),
        (4, "97", "Power Music Covers\nUnleash the Beats Covers\nNon compliant", True),
    ],
)
def test_checkbox_selections_are_flagged_at_ingest(form_id, field, value, flagged):
    values = magento_orders.order_values_from_result(
        result("1", affiliate=value, form_id=form_id, field=field), form_id
    )
    assert values["music_affiliate"] == value
    assert (values.get("affiliate_flag_status") == "open") is flagged
    if flagged:
        assert values["music_affiliate_selections"] == value
