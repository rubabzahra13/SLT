#!/usr/bin/env python3
"""Read-only checks of Magento WebForms result filters.

GET only. Does not post to the CRM, touch the database, or change the poller.
Reads WF_BASE, WF_ACCESS_TOKEN, and MAGENTO_POLL_FORM_IDS from the environment.

Never prints the access token, the Authorization header, submission fields,
or response bodies.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
import secrets
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from typing import Any

from magento_poller.config import ConfigError, parse_form_ids
from magento_poller.http_client import extract_results

TIMEOUT_SECONDS = 120
USER_AGENT = "slt-magento-filter-test/1.0"
TS_FORMAT = "%Y-%m-%d %H:%M:%S"


def _host(base: str) -> str:
    return urllib.parse.urlparse(base).netloc or base


def _force_ipv6() -> None:
    """Same hostname. Restrict DNS to IPv6, which is how this client was allowlisted."""
    original = socket.getaddrinfo

    def ipv6_only(*args: Any, **kwargs: Any) -> list:
        rows = original(*args, **kwargs)
        picked = [row for row in rows if row[0] == socket.AF_INET6]
        return picked or rows

    socket.getaddrinfo = ipv6_only  # type: ignore[assignment]


def _public_error(status: int, raw: bytes) -> str:
    text = raw.decode("utf-8", "replace").strip()
    if status == 0:
        return text[:180] or "connection failed"
    if text[:1] == "<" or text[:9].lower().startswith("<!doctype"):
        if status in (403, 429, 503):
            return "html block page (Cloudflare or similar), body not printed"
        return "html response, body not printed"
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        return "non-JSON response, body not printed"
    if isinstance(payload, dict):
        message = str(payload.get("message") or "")[:180]
        return message or "JSON error object without a message"
    return "JSON response was not a submission list"


def _oauth_header(url: str) -> str:
    """OAuth 1.0a (HMAC-SHA256) header. Query parameters are part of the signature."""
    consumer_key = os.environ.get("WF_CONSUMER_KEY", "").strip()
    consumer_secret = os.environ.get("WF_CONSUMER_SECRET", "").strip()
    token = os.environ.get("WF_ACCESS_TOKEN", "").strip()
    token_secret = os.environ.get("WF_ACCESS_TOKEN_SECRET", "").strip()

    def enc(value: str) -> str:
        return urllib.parse.quote(str(value), safe="~")

    parsed = urllib.parse.urlsplit(url)
    base_url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, "", ""))
    params: dict[str, str] = {
        "oauth_consumer_key": consumer_key,
        "oauth_nonce": secrets.token_hex(16),
        "oauth_signature_method": "HMAC-SHA256",
        "oauth_timestamp": str(int(time.time())),
        "oauth_token": token,
        "oauth_version": "1.0",
    }
    all_params = list(params.items()) + urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    normalized = "&".join(f"{enc(k)}={enc(v)}" for k, v in sorted(all_params))
    base_string = "&".join(["GET", enc(base_url), enc(normalized)])
    key = f"{enc(consumer_secret)}&{enc(token_secret)}"
    digest = hmac.new(key.encode(), base_string.encode(), hashlib.sha256).digest()
    params["oauth_signature"] = base64.b64encode(digest).decode()
    return "OAuth " + ", ".join(f'{enc(k)}="{enc(v)}"' for k, v in sorted(params.items()))


def _request(url: str, token: str) -> tuple[int, bytes, float, str]:
    if os.environ.get("WF_CONSUMER_KEY", "").strip():
        authorization = _oauth_header(url)
    else:
        authorization = f"Bearer {token}"
    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "Authorization": authorization,
            "User-Agent": USER_AGENT,
        },
        method="GET",
    )
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            raw = response.read()
            status = response.status
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        status = exc.code
    except Exception as exc:
        elapsed = time.perf_counter() - started
        return 0, str(exc)[:180].encode(), elapsed, ""
    elapsed = time.perf_counter() - started
    content_type = ""
    return status, raw, elapsed, content_type


def _build_url(base: str, form_id: int, filt: dict[str, Any] | None) -> tuple[str, str]:
    """Encode the filter with urlencode. Do not splice raw JSON into the URL."""
    path = f"{base.rstrip('/')}/V1/webforms/form/{form_id}/results"
    if not filt:
        return path, ""
    # quote (not quote_plus) so spaces are %20, matching the OAuth signature encoding.
    query = urllib.parse.urlencode(
        {"filter": json.dumps(filt, separators=(",", ":"))},
        quote_via=urllib.parse.quote,
    )
    return f"{path}?{query}", query


def _result_id(item: dict[str, Any]) -> int | None:
    raw = item.get("result_id")
    if raw is None or not str(raw).strip().isdigit():
        return None
    return int(str(raw).strip())


def _created_at(item: dict[str, Any]) -> str:
    return str(item.get("created_at") or "").strip()


def _parse_ts(value: str) -> datetime | None:
    try:
        return datetime.strptime(value, TS_FORMAT)
    except ValueError:
        return None


def _keys_of(items: list[dict[str, Any]]) -> set[str]:
    keys: set[str] = set()
    for item in items:
        keys.update(item.keys())
    return keys


def _parser_ok(payload: Any) -> tuple[bool, str]:
    try:
        parsed = extract_results(payload)
    except ValueError as exc:
        return False, str(exc)
    return True, f"extract_results accepted {len(parsed)} objects"


def _ascending(ids: list[int]) -> bool:
    return all(ids[index] <= ids[index + 1] for index in range(len(ids) - 1))


def _summarize_ids(items: list[dict[str, Any]]) -> dict[str, Any]:
    ids = [_result_id(item) for item in items]
    numeric = [value for value in ids if value is not None]
    stamps = [_created_at(item) for item in items]
    parsed = [value for value in stamps if _parse_ts(value)]
    date_only = [value for value in stamps if len(value) == 10]
    return {
        "count": len(items),
        "ids": numeric,
        "non_numeric": len(ids) - len(numeric),
        "unique": len(numeric) == len(set(numeric)) and len(numeric) == len(items),
        "ascending": _ascending(numeric),
        "id_min": min(numeric) if numeric else None,
        "id_max": max(numeric) if numeric else None,
        "created_min": min(parsed) if parsed else None,
        "created_max": max(parsed) if parsed else None,
        "with_time": len(parsed),
        "date_only": len(date_only),
        "keys": sorted(_keys_of(items)),
    }


def _pick_id_window(ids: list[int]) -> tuple[int, int, list[int]] | None:
    """A small inclusive span that is a proper subset of the form."""
    ordered = sorted(set(ids))
    if len(ordered) < 2:
        return None
    for start in range(len(ordered)):
        for end in range(start + 1, min(start + 40, len(ordered))):
            low, high = ordered[start], ordered[end]
            inside = [value for value in ordered if low <= value <= high]
            if 2 <= len(inside) <= 6 and len(inside) < len(ordered):
                return low, high, inside
    return None


def _pick_lower_bound(ids: list[int]) -> tuple[int, list[int]] | None:
    ordered = sorted(set(ids))
    if len(ordered) < 2:
        return None
    # High bound so a working filter returns a handful of rows, not the archive.
    bound = ordered[-5] if len(ordered) > 5 else ordered[len(ordered) // 2]
    expected = [value for value in ordered if value >= bound]
    if not expected or len(expected) == len(ordered):
        return None
    return bound, expected


def _pick_single(ids: list[int]) -> int | None:
    ordered = sorted(set(ids))
    if not ordered:
        return None
    return ordered[len(ordered) // 2]


def _pick_day(items: list[dict[str, Any]]) -> tuple[str, list[int]] | None:
    by_day: dict[str, list[int]] = {}
    for item in items:
        stamp = _parse_ts(_created_at(item))
        result_id = _result_id(item)
        if stamp is None or result_id is None:
            continue
        by_day.setdefault(stamp.date().isoformat(), []).append(result_id)
    candidates = [
        (day, sorted(found))
        for day, found in by_day.items()
        if 1 <= len(found) < len(items)
    ]
    if not candidates:
        return None
    # Prefer a day with several rows so an ignored filter is obvious.
    candidates.sort(key=lambda item: (-len(item[1]), item[0]))
    return candidates[0]


def _pick_timestamp_window(
    items: list[dict[str, Any]],
) -> tuple[str, str, list[int], list[int]] | None:
    """Narrow clock window on one day that excludes other rows from that day."""
    grouped: dict[str, list[tuple[datetime, int]]] = {}
    for item in items:
        stamp = _parse_ts(_created_at(item))
        result_id = _result_id(item)
        if stamp is None or result_id is None:
            continue
        grouped.setdefault(stamp.date().isoformat(), []).append((stamp, result_id))
    best: tuple[str, str, list[int], list[int]] | None = None
    for rows in grouped.values():
        rows.sort()
        if len(rows) < 3 or len({stamp for stamp, _ in rows}) < 2:
            continue
        start, end = rows[1][0], rows[-2][0]
        if start > end:
            continue
        inside = [result_id for stamp, result_id in rows if start <= stamp <= end]
        day_ids = [result_id for _, result_id in rows]
        if len(inside) == len(day_ids) or not inside:
            continue
        if best is None or len(inside) < len(best[2]):
            best = (
                start.strftime(TS_FORMAT),
                end.strftime(TS_FORMAT),
                sorted(inside),
                sorted(day_ids),
            )
    return best


def _id_delta(actual: list[int], expected: list[int]) -> str:
    actual_set = set(actual)
    expected_set = set(expected)
    missing = sorted(expected_set - actual_set)
    extra = sorted(actual_set - expected_set)

    def preview(values: list[int]) -> str:
        shown = ", ".join(str(value) for value in values[:8])
        if len(values) > 8:
            return f"{shown}, +{len(values) - 8} more"
        return shown or "-"

    return (
        f"missing={len(missing)} [{preview(missing)}] "
        f"extra={len(extra)} [{preview(extra)}]"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Read-only Magento WebForms filter checks")
    parser.add_argument("--form-id", type=int, default=0, help="Form to test. Default: first configured id")
    parser.add_argument(
        "--ipv6",
        action="store_true",
        help="Resolve the same WF_BASE host over IPv6 only",
    )
    args = parser.parse_args(argv)

    import os

    base = (os.environ.get("WF_BASE") or "").strip().rstrip("/")
    token = (os.environ.get("WF_ACCESS_TOKEN") or "").strip()
    form_raw = (os.environ.get("MAGENTO_POLL_FORM_IDS") or "").strip()
    if not base or not token or not form_raw:
        print(
            "Missing WF_BASE, WF_ACCESS_TOKEN, or MAGENTO_POLL_FORM_IDS in the environment.",
            file=sys.stderr,
        )
        return 2
    try:
        form_ids = parse_form_ids(form_raw)
    except ConfigError as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 2
    form_id = args.form_id or form_ids[0]
    if form_id < 1:
        print("form id must be positive", file=sys.stderr)
        return 2
    if args.ipv6:
        _force_ipv6()

    host = _host(base)
    print(f"host={host}")
    print(f"form_id={form_id}")
    print(f"configured_form_ids={','.join(str(value) for value in form_ids)}")
    print(f"address_family={'ipv6' if args.ipv6 else 'system'}")
    print(f"timeout_seconds={TIMEOUT_SECONDS}")
    print("method=GET auth=bearer query_encoding=urllib.parse.urlencode")

    def run(label: str, filt: dict[str, Any] | None) -> tuple[int, list[dict[str, Any]], float, str]:
        url, query = _build_url(base, form_id, filt)
        status, raw, elapsed, _content_type = _request(url, token)
        print(
            f"\n[{label}] status={status} bytes={len(raw)} "
            f"duration_s={elapsed:.3f} params={query or '(none)'}"
        )
        if filt is not None:
            print(f"[{label}] filter_structure={json.dumps(filt, separators=(',', ':'))}")
        if status != 200:
            print(f"[{label}] error={_public_error(status, raw)}")
            return status, [], elapsed, "http error"
        try:
            payload = json.loads(raw.decode("utf-8", "replace"))
        except json.JSONDecodeError:
            print(f"[{label}] error=response was not JSON")
            return status, [], elapsed, "invalid json"
        ok, detail = _parser_ok(payload)
        print(f"[{label}] parser={detail if ok else 'REJECTED: ' + detail}")
        if not ok:
            return status, [], elapsed, "parser rejected"
        items = extract_results(payload)
        summary = _summarize_ids(items)
        print(
            f"[{label}] records={summary['count']} id_min={summary['id_min']} "
            f"id_max={summary['id_max']} unique={summary['unique']} "
            f"ascending={summary['ascending']} non_numeric_ids={summary['non_numeric']}"
        )
        print(
            f"[{label}] created_min={summary['created_min']} created_max={summary['created_max']} "
            f"timestamps={summary['with_time']} date_only={summary['date_only']}"
        )
        print(f"[{label}] top_level_keys={summary['keys']}")
        return status, items, elapsed, "ok"

    status, baseline, baseline_elapsed, baseline_note = run("baseline", None)
    if status != 200 or not baseline:
        print("\nStopped after the baseline request. No further calls were made.")
        return 1 if status != 200 else 0

    base_summary = _summarize_ids(baseline)
    base_ids = base_summary["ids"]
    base_keys = set(base_summary["keys"])
    print(
        f"\n[baseline] structure_has_fields={'fields' in base_keys} "
        f"structure_has_result_id={'result_id' in base_keys} "
        f"structure_has_created_at={'created_at' in base_keys}"
    )

    rows: list[dict[str, str]] = [
        {
            "test": "Unfiltered baseline",
            "http": str(status),
            "applied": "N/A",
            "records": str(len(baseline)),
            "expected": "full list for this form",
            "duration": f"{baseline_elapsed:.3f}",
            "conclusion": baseline_note,
        }
    ]

    window = _pick_id_window(base_ids)
    lower = _pick_lower_bound(base_ids)
    single = _pick_single(base_ids)
    day = _pick_day(baseline)
    clock = _pick_timestamp_window(baseline)

    def finish_id_test(
        label: str,
        title: str,
        filt: dict[str, Any],
        expected: list[int],
        *,
        kind: str,
    ) -> None:
        status_code, items, elapsed, note = run(label, filt)
        if status_code != 200:
            rows.append(
                {
                    "test": title,
                    "http": str(status_code),
                    "applied": "no",
                    "records": "0",
                    "expected": str(len(expected)),
                    "duration": f"{elapsed:.3f}",
                    "conclusion": note,
                }
            )
            return
        summary = _summarize_ids(items)
        actual = summary["ids"]
        same_shape = set(summary["keys"]) == base_keys or set(summary["keys"]).issuperset(
            {"result_id", "form_id", "created_at", "fields"}
        )
        matches = sorted(actual) == expected
        ignored = sorted(actual) == sorted(base_ids) and expected != sorted(base_ids)
        if matches and not ignored:
            applied = "yes"
            conclusion = (
                "returned ids match the baseline range, in ascending order"
                if summary["ascending"]
                else "ids match the range but are not ascending"
            )
        elif ignored:
            applied = "no"
            conclusion = "response matches the unfiltered baseline; filter was not applied"
        elif status_code == 200 and not matches:
            applied = "partial" if set(actual) & set(expected) else "no"
            conclusion = "returned ids differ from the expected range"
        else:
            applied = "no"
            conclusion = note
        if not same_shape:
            conclusion += "; top-level keys differ from baseline"
        print(f"[{label}] expected_ids={len(expected)} {_id_delta(actual, expected)}")
        print(f"[{label}] same_top_level_keys={set(summary['keys']) == base_keys}")
        if kind == "lower" and actual:
            older = [value for value in actual if value < expected[0]]
            print(f"[{label}] older_than_bound={len(older)}")
        rows.append(
            {
                "test": title,
                "http": str(status_code),
                "applied": applied,
                "records": str(summary["count"]),
                "expected": str(len(expected)),
                "duration": f"{elapsed:.3f}",
                "conclusion": conclusion,
            }
        )

    if window is None:
        print("\n[result_id range] skipped: baseline does not contain a small proper subset")
    else:
        low, high, expected = window
        finish_id_test(
            "result_id_range",
            "result_id range",
            {"result_id": {"from": low, "to": high}},
            expected,
            kind="range",
        )

    if lower is None:
        print("\n[result_id lower] skipped: could not choose a proper lower bound")
    else:
        bound, expected = lower
        finish_id_test(
            "result_id_lower",
            "result_id lower bound",
            {"result_id": {"from": bound}},
            expected,
            kind="lower",
        )

    if single is None:
        print("\n[result_id single] skipped: baseline has no numeric ids")
    else:
        finish_id_test(
            "result_id_single",
            "Single result_id",
            {"result_id": {"from": single, "to": single}},
            [single],
            kind="single",
        )

    if day is None:
        print("\n[created_at day] skipped: no calendar day is a proper subset")
    else:
        day_text, expected = day
        status_code, items, elapsed, note = run(
            "created_at_day",
            {"created_at": {"from": day_text, "to": day_text}},
        )
        if status_code != 200:
            rows.append(
                {
                    "test": "created_at date range",
                    "http": str(status_code),
                    "applied": "no",
                    "records": "0",
                    "expected": str(len(expected)),
                    "duration": f"{elapsed:.3f}",
                    "conclusion": note,
                }
            )
        else:
            summary = _summarize_ids(items)
            actual_ids = summary["ids"]
            actual_days = set()
            for item in items:
                stamp = _parse_ts(_created_at(item))
                if stamp is not None:
                    actual_days.add(stamp.date().isoformat())
            matches = sorted(actual_ids) == expected
            ignored = sorted(actual_ids) == sorted(base_ids)
            outside = actual_days - {day_text}
            if matches and not outside:
                applied = "yes"
                conclusion = f"inclusive calendar day {day_text}; boundaries included; no other dates"
            elif ignored:
                applied = "no"
                conclusion = "response matches the unfiltered baseline; date filter was not applied"
            else:
                applied = "partial"
                conclusion = (
                    f"dates_returned={sorted(actual_days)[:6]} outside_requested={sorted(outside)[:6]}"
                )
            print(
                f"[created_at_day] requested_day={day_text} expected_ids={len(expected)} "
                f"{_id_delta(actual_ids, expected)} days={sorted(actual_days)}"
            )
            rows.append(
                {
                    "test": "created_at date range",
                    "http": str(status_code),
                    "applied": applied,
                    "records": str(summary["count"]),
                    "expected": str(len(expected)),
                    "duration": f"{elapsed:.3f}",
                    "conclusion": conclusion,
                }
            )

    if clock is None:
        print("\n[created_at timestamp] skipped: no day has a time window that excludes other rows")
        rows.append(
            {
                "test": "created_at timestamp range",
                "http": "-",
                "applied": "-",
                "records": "-",
                "expected": "-",
                "duration": "-",
                "conclusion": "not run; baseline has no distinguishable time window",
            }
        )
    else:
        start, end, precise, whole_day = clock
        status_code, items, elapsed, note = run(
            "created_at_timestamp",
            {"created_at": {"from": start, "to": end}},
        )
        if status_code != 200:
            rows.append(
                {
                    "test": "created_at timestamp range",
                    "http": str(status_code),
                    "applied": "no",
                    "records": "0",
                    "expected": str(len(precise)),
                    "duration": f"{elapsed:.3f}",
                    "conclusion": f"rejected or failed: {note}",
                }
            )
        else:
            summary = _summarize_ids(items)
            actual = summary["ids"]
            start_dt = datetime.strptime(start, TS_FORMAT)
            end_dt = datetime.strptime(end, TS_FORMAT)
            outside_clock = 0
            for item in items:
                stamp = _parse_ts(_created_at(item))
                if stamp is None or stamp < start_dt or stamp > end_dt:
                    outside_clock += 1
            matches_precise = sorted(actual) == precise
            matches_day = sorted(actual) == whole_day
            matches_all = sorted(actual) == sorted(base_ids)
            if matches_precise and outside_clock == 0:
                applied = "yes"
                conclusion = "timestamp bounds applied; no row outside the clock window"
            elif matches_day and not matches_precise:
                applied = "day-only"
                conclusion = (
                    "HTTP 200 but the body matches the whole calendar day, "
                    "not the clock window. Time of day was not applied."
                )
            elif matches_all:
                applied = "no"
                conclusion = "HTTP 200 and the body matches the unfiltered baseline. Filter ignored."
            elif outside_clock == 0 and set(actual) == set(precise):
                applied = "yes"
                conclusion = "ids match the clock window"
            else:
                applied = "unexpected"
                conclusion = (
                    f"outside_clock_window={outside_clock} "
                    f"precise_expected={len(precise)} day_expected={len(whole_day)}"
                )
            print(
                f"[created_at_timestamp] window={start} .. {end} "
                f"precise_expected={len(precise)} day_expected={len(whole_day)} "
                f"outside_clock={outside_clock} {_id_delta(actual, precise)}"
            )
            rows.append(
                {
                    "test": "created_at timestamp range",
                    "http": str(status_code),
                    "applied": applied,
                    "records": str(summary["count"]),
                    "expected": f"{len(precise)} in clock window; {len(whole_day)} on that day",
                    "duration": f"{elapsed:.3f}",
                    "conclusion": conclusion,
                }
            )

    print("\n== summary ==")
    for row in rows:
        print(
            f"{row['test']}\tHTTP {row['http']}\tapplied={row['applied']}\t"
            f"records={row['records']}\texpected={row['expected']}\t"
            f"duration_s={row['duration']}\t{row['conclusion']}"
        )
    failed = [row for row in rows if row["http"] not in ("200", "-")]
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
