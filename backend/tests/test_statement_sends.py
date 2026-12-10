"""Statement send times: one row per email, first send wins per line."""
from __future__ import annotations

from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.models.statement_send import StatementSend
from app.services.statement_sends import first_sent_times, record_send

FIRST = datetime(2026, 12, 10, 13, 30, tzinfo=timezone.utc)
LATER = datetime(2026, 12, 12, 20, 5, tzinfo=timezone.utc)


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:")
    StatementSend.__table__.create(engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()
    engine.dispose()


def test_one_row_per_email_and_first_time_is_kept(db):
    record_send(db, producer="  Casey  Marlow ", row_ids=["a"], sent_at=FIRST)
    record_send(db, producer="Casey Marlow", row_ids=["a", "b", "b"], sent_at=LATER)

    assert db.query(StatementSend).count() == 2
    times = first_sent_times(db)["CASEY MARLOW"]
    assert times == {"a": FIRST.isoformat(), "b": LATER.isoformat()}


def test_nothing_saved_without_rows(db):
    record_send(db, producer="Casey", row_ids=[], sent_at=FIRST)
    assert first_sent_times(db) == {}


def _send(db, monkeypatch, *, gmail_fails):
    from types import SimpleNamespace

    from app.api import gmail

    def send_email(**_):
        if gmail_fails:
            raise RuntimeError("gmail down")

    monkeypatch.setattr(
        gmail.GmailService,
        "get_active_connection",
        lambda db: SimpleNamespace(is_active=True),
    )
    monkeypatch.setattr(gmail.GmailService, "send_email", send_email)
    payload = gmail.SendEmailRequest(
        to_email="producer@example.com",
        subject="Statement",
        body="Body",
        statement={"producer": "Casey", "row_ids": ["a"]},
    )
    return gmail.send_email_via_gmail(payload, db=db, user=SimpleNamespace(id="u1"))


def test_accepted_email_is_recorded(db, monkeypatch):
    res = _send(db, monkeypatch, gmail_fails=False)
    assert first_sent_times(db) == {"CASEY": {"a": res["sent_at"]}}
    assert db.query(StatementSend).one().sent_by == "u1"


def test_failed_email_is_not_recorded(db, monkeypatch):
    from fastapi import HTTPException

    with pytest.raises(HTTPException):
        _send(db, monkeypatch, gmail_fails=True)
    assert db.query(StatementSend).count() == 0
