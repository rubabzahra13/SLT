"""Unit tests for statement month rebuild helpers (no live Storage)."""

from __future__ import annotations

from datetime import date
from unittest.mock import MagicMock, patch

from app.services.statement_prebuild import (
    _period_months,
    _finished_months_ytd,
    _retention_cutoff,
    run_storage_retention,
)
from app.services.statement_storage import is_assemble_period_folder
from app.services.statement_xlsx import build_payroll_xlsx, zip_files
from app.services.statement_invalidation import _slot_from_when


def test_period_months_spans_year():
    assert _period_months(date(2026, 1, 1), date(2026, 3, 15)) == [
        (2026, 1),
        (2026, 2),
        (2026, 3),
    ]


def test_finished_months_ytd_skips_current():
    assert _finished_months_ytd(date(2026, 12, 9)) == [
        (2026, m) for m in range(1, 12)
    ]
    assert _finished_months_ytd(date(2026, 1, 5)) == []


def test_slot_from_when():
    assert _slot_from_when("2026-03-15T12:00:00+00:00") == (2026, 3)
    assert _slot_from_when(date(2026, 7, 1)) == (2026, 7)


def test_xlsx_and_zip_round_trip_magic():
    rows = [
        {
            "completedDate": "2026-03-01",
            "programName": "North Gym",
            "category": "School / All Star Cheer",
            "subtype": "-",
            "package": "Gold",
            "timeLimit": "2:30",
            "voiceoverAddon": "",
            "rushFee": "None",
            "danceExtraSongs": "",
            "danceExtraSongTime": "",
            "producerRate": "40%",
            "voiceoverPayout": "",
            "rushPayout": "",
            "miscellaneousAdjustment": "",
            "danceExtraSongsPayout": "",
            "danceExtraSongTimePayout": "",
            "totalPayout": "$120",
            "producerName": "Casey",
            "voProducer": "",
            "originalProducer": "",
            "recId": "1",
            "rawTotalPayout": 120,
        }
    ]
    xlsx = build_payroll_xlsx(rows, producer_name="Casey", period_label="Mar 2026")
    assert xlsx[:2] == b"PK"
    zipped = zip_files([("Casey_2026-03.xlsx", xlsx)])
    assert zipped[:2] == b"PK"
    assert len(zipped) < len(xlsx) + 500


def test_mark_stale_is_best_effort():
    from app.services.statement_invalidation import mark_statement_month_stale

    db = MagicMock()
    db.query.side_effect = RuntimeError("db down")
    # Must not raise.
    mark_statement_month_stale(
        db,
        entry_id="x",
        action="update",
        when="2026-03-01",
        producer_key="Casey",
    )


def test_retention_cutoff_keeps_n_months():
    # Keep 3 months as of Mar 2026 → Jan 2026 is the oldest kept.
    assert _retention_cutoff(3, date(2026, 3, 15)) == (2026, 1)
    assert _retention_cutoff(1, date(2026, 3, 15)) == (2026, 3)


def test_assemble_period_folder_detection():
    assert is_assemble_period_folder("y_20260101_20261209")
    assert is_assemble_period_folder("w_20261123_20261129")
    assert not is_assemble_period_folder("2026-03")


def test_run_storage_retention_deletes_old_month_rows():
    old = MagicMock()
    old.storage_path = "payroll/casey/2024-01/abc.xlsx"
    q = MagicMock()
    q.filter.return_value.all.return_value = [old]
    producers_q = MagicMock()
    producers_q.order_by.return_value.all.return_value = []

    db = MagicMock()
    # First query = StatementMonthFile old rows; second = Producer list.
    db.query.side_effect = [q, producers_q]

    with patch(
        "app.services.statement_prebuild.storage.delete_objects", return_value=1
    ) as delete_objects, patch(
        "app.services.statement_prebuild.storage.prune_assemble_orphans",
        return_value=2,
    ):
        result = run_storage_retention(db, aggressive=False)

    delete_objects.assert_called_once_with([old.storage_path])
    db.delete.assert_called_once_with(old)
    db.commit.assert_called()
    assert result["month_rows_removed"] == 1
    assert result["assemble_objects_removed"] == 2
