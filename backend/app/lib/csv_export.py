"""Shared premium CSV formatting for streaming board exports.

Keep this single-pass and cheap: format cells while writing chunks — do not
re-query or materialize the full result set.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

# Excel opens UTF-8 correctly when the file starts with a BOM.
CSV_UTF8_BOM = "\ufeff"

_FORM_TYPE_LABELS: dict[str, str] = {
    "school-all-star-cheer": "School/All Star Cheer",
    "school-all-star-dance": "School/All Star Dance",
    "marching-band": "Marching Band",
    "sports-entertainment": "Sports Entertainment",
    "school-anthem": "School Anthem",
}

_CHEER_SUBTYPE_LABELS: dict[str, str] = {
    "all-star-cheer": "All Star Cheer",
    "school-cheer-viroc-yes": "VIROC",
    "school-cheer-viroc-no": "School Cheer",
    "youth-rec-cheer": "Youth Rec Cheer",
}

_DANCE_SUBTYPE_LABELS: dict[str, str] = {
    "pom": "Pom",
    "hip-hop": "Hip Hop",
    "team-performance-variety": "Team Performance / Variety",
    "gameday": "Game Day",
    "jazz-kick": "Jazz / Kick",
}

_STATUS_LABELS: dict[str, str] = {
    "pending": "Pending",
    "in_progress": "In progress",
    "completed": "Completed",
    "in_mtd": "In MTD",
    "in_payroll": "In payroll",
    "ongoing": "Ongoing",
    "outsourced": "Outsourced",
    "paid": "Paid",
    "archived": "Archived",
}


def csv_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    return str(value).strip()


def csv_form_type(value: Any) -> str:
    raw = csv_text(value)
    if not raw:
        return ""
    return _FORM_TYPE_LABELS.get(raw, raw.replace("-", " ").title())


def csv_cheer_subtype(value: Any) -> str:
    raw = csv_text(value)
    if not raw:
        return ""
    return _CHEER_SUBTYPE_LABELS.get(raw, raw.replace("-", " ").title())


def csv_dance_subtype(value: Any) -> str:
    raw = csv_text(value)
    if not raw:
        return ""
    return _DANCE_SUBTYPE_LABELS.get(raw, raw.replace("-", " ").title())


def csv_status(value: Any) -> str:
    raw = csv_text(value)
    if not raw:
        return ""
    key = raw.lower().replace(" ", "_")
    return _STATUS_LABELS.get(key, raw.replace("_", " ").title())


def csv_yes_no(value: Any) -> str:
    return "Yes" if bool(value) else "No"


def csv_money(value: Any) -> str:
    """USD with thousands separators; omit cents when whole dollars."""
    if value is None or value == "":
        return ""
    try:
        amount = float(value)
    except (TypeError, ValueError):
        return csv_text(value)
    if amount == int(amount):
        return f"${int(amount):,}"
    return f"${amount:,.2f}"


def csv_date(value: Any) -> str:
    """Normalize date-only values to YYYY-MM-DD."""
    if value is None or value == "":
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raw = csv_text(value)
    if not raw:
        return ""
    # Already ISO date / datetime
    if len(raw) >= 10 and raw[4] == "-" and raw[7] == "-":
        return raw[:10]
    return raw


def csv_datetime(value: Any) -> str:
    """Excel-friendly timestamp: YYYY-MM-DD HH:MM (24h)."""
    if value is None or value == "":
        return ""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M")
    if isinstance(value, date):
        return value.isoformat()
    raw = csv_text(value)
    if not raw:
        return ""
    try:
        # Handle trailing Z
        normalized = raw.replace("Z", "+00:00") if raw.endswith("Z") else raw
        parsed = datetime.fromisoformat(normalized)
        return parsed.strftime("%Y-%m-%d %H:%M")
    except ValueError:
        if len(raw) >= 10 and raw[4] == "-" and raw[7] == "-":
            return raw[:10]
        return raw


def csv_export_filename(prefix: str, when: date | None = None) -> str:
    day = when or date.today()
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in prefix)
    return f"{safe}_{day.isoformat()}.csv"


def csv_content_disposition(filename: str) -> str:
    return f'attachment; filename="{filename}"'
