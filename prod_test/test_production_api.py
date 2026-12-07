#!/usr/bin/env python3
"""Read-only connectivity and filter test for the PRODUCTION WebForms API.

GET requests only. Standard library only. Imports nothing from the SLT app or
vps_poller, writes no files, and never touches the database or ingest route.

Reads PRODUCTION_* values from the repo-root .env (nothing else from it).
Never prints credentials, headers, submission field values or response bodies.

    python3 prod_test/test_production_api.py            # all tests
    python3 prod_test/test_production_api.py --ipv4     # force IPv4
    python3 prod_test/test_production_api.py --connect-only
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import secrets
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parent.parent / ".env"
PRODUCTION_HOST = "powermusiccheer.com"
FORM_IDS = (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14)  # same set staging polls
USER_AGENT = "slt-prod-connectivity-test/1.0"
PAUSE_SECONDS = 0.5
TS = "%Y-%m-%d %H:%M:%S"


def load_credentials() -> dict[str, str]:
    values: dict[str, str] = {}
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.partition("=")
        if sep and key.strip().startswith("PRODUCTION_"):
            values[key.strip()] = value.strip().strip("\"'")
    needed = ("BASE_URL", "CONSUMER_KEY", "CONSUMER_SECRET", "ACCESS_TOKEN", "ACCESS_TOKEN_SECRET")
    missing = [f"PRODUCTION_{n}" for n in needed if not values.get(f"PRODUCTION_{n}")]
    if missing:
        sys.exit("Missing in .env: " + ", ".join(missing))
    host = urllib.parse.urlsplit(values["PRODUCTION_BASE_URL"]).hostname or ""
    if host.removeprefix("www.") != PRODUCTION_HOST:
        sys.exit(f"Refusing to run: PRODUCTION_BASE_URL host is {host!r}")
    return values


def _enc(value: object) -> str:
    return urllib.parse.quote(str(value), safe="~")


def oauth_header(url: str, creds: dict[str, str]) -> str:
    """OAuth 1.0a, HMAC-SHA256, query included: same signing as the staging pollers."""
    parsed = urllib.parse.urlsplit(url)
    base_url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, "", ""))
    oauth = {
        "oauth_consumer_key": creds["PRODUCTION_CONSUMER_KEY"],
        "oauth_nonce": secrets.token_hex(16),
        "oauth_signature_method": "HMAC-SHA256",
        "oauth_timestamp": str(int(time.time())),
        "oauth_token": creds["PRODUCTION_ACCESS_TOKEN"],
        "oauth_version": "1.0",
    }
    pairs = list(oauth.items()) + urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    normalized = "&".join(f"{_enc(k)}={_enc(v)}" for k, v in sorted(pairs))
    base_string = "&".join(["GET", _enc(base_url), _enc(normalized)])
    key = f"{_enc(creds['PRODUCTION_CONSUMER_SECRET'])}&{_enc(creds['PRODUCTION_ACCESS_TOKEN_SECRET'])}"
    oauth["oauth_signature"] = base64.b64encode(
        hmac.new(key.encode(), base_string.encode(), hashlib.sha256).digest()
    ).decode()
    return "OAuth " + ", ".join(f'{_enc(k)}="{_enc(v)}"' for k, v in sorted(oauth.items()))


def get(creds, path: str, filt: dict | None = None, auth: str = "oauth"):
    """Return (status, parsed_json_or_None, short_error, byte_count). Status 0 = no connection."""
    url = creds["PRODUCTION_BASE_URL"].rstrip("/") + path
    if filt:
        url += "?" + urllib.parse.urlencode(
            {"filter": json.dumps(filt, separators=(",", ":"))}, quote_via=urllib.parse.quote
        )
    authorization = (
        "Bearer " + creds["PRODUCTION_ACCESS_TOKEN"] if auth == "bearer" else oauth_header(url, creds)
    )
    request = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "Authorization": authorization, "User-Agent": USER_AGENT},
        method="GET",
    )
    time.sleep(PAUSE_SECONDS)
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as exc:
        status, raw = exc.code, exc.read()
    except Exception as exc:
        return 0, None, str(exc)[:150], 0
    try:
        payload = json.loads(raw)
    except ValueError:
        return status, None, "non-JSON body (HTML block page?)", len(raw)
    error = ""
    if status != 200:
        error = str(payload.get("message", ""))[:150] if isinstance(payload, dict) else ""
    return status, payload, error, len(raw)


def results(creds, form_id: int, filt: dict | None = None) -> list[dict]:
    status, payload, error, _ = get(creds, f"/V1/webforms/form/{form_id}/results", filt)
    if status == 200 and isinstance(payload, list):
        return payload
    raise RuntimeError(f"HTTP {status} {error or 'response was not a list'}")


def ids(items) -> set[int]:
    return {int(i["result_id"]) for i in items}


def span(items) -> str:
    if not items:
        return "-"
    stamps = sorted(str(i.get("created_at")) for i in items)
    return f"{stamps[0]} .. {stamps[-1]} | result_id {min(ids(items))}..{max(ids(items))}"


def field_ids(metadata: dict) -> set[str]:
    found: set[str] = set()

    def walk(node):
        if isinstance(node, dict):
            if "type" in node and "name" in node and node.get("field_id") is not None:
                found.add(str(node["field_id"]))
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(metadata.get("fields", metadata))
    return found


def check(label: str, got: list[dict], expected: set[int], total: int) -> bool:
    actual = ids(got)
    ok = actual == expected
    verdict = "PASS" if ok else ("FAIL (filter ignored)" if len(actual) == total else "FAIL")
    print(f"  {label}: returned={len(actual)} expected={len(expected)} of {total} -> {verdict}")
    if not ok:
        print(f"      missing={len(expected - actual)} extra={len(actual - expected)}")
    return ok


def connectivity(creds) -> bool:
    print("\n== 1. Connectivity and authentication ==")
    for auth in ("oauth", "bearer"):
        status, _, error, size = get(creds, "/V1/webforms/form/11", auth=auth)
        print(f"  {auth:<6} GET /V1/webforms/form/11 -> HTTP {status} ({size} bytes) {error}")
        if auth == "oauth" and status != 200:
            return False
    return True


def forms(creds) -> None:
    print("\n== 2. Form metadata ==")
    for form_id in range(1, 15):
        status, payload, error, _ = get(creds, f"/V1/webforms/form/{form_id}")
        if isinstance(payload, list) and payload:  # metadata is a one-item list
            payload = payload[0]
        if status != 200 or not isinstance(payload, dict):
            print(f"  form {form_id}: HTTP {status} {error}")
            continue
        print(
            f"  form {form_id}: id={payload.get('form_id')} fields={len(field_ids(payload))} "
            f"name={payload.get('name')!r}"
        )


def recent(creds, today) -> None:
    print("\n== 3. created_at windows on every polled form ==")
    windows = {
        "today": today,
        "yesterday+": today - timedelta(days=1),  # what the staging pollers send
        "last 7d": today - timedelta(days=7),
    }
    print(f"  UTC date: {today}. Each cell is count (rows older than the bound).")
    sample = None
    recent_all: list[dict] = []
    for form_id in FORM_IDS:
        cells = []
        for label, start in windows.items():
            try:
                items = results(creds, form_id, {"created_at": {"from": start.isoformat()}})
            except RuntimeError as exc:
                cells.append(f"{label}={exc}")
                continue
            older = sum(1 for i in items if str(i.get("created_at"))[:10] < start.isoformat())
            cells.append(f"{label}={len(items)} ({older})")
            if label == "last 7d" and items:
                recent_all += items
                sample = sample or items[0]
                if form_id == 2:
                    urls = [
                        (str(i.get("submitted_from_serialized")) + str(i.get("referrer_page"))).lower()
                        for i in items
                    ]
                    routed = sum("schoolcheerorder" in u or "vroccheerorder" in u for u in urls)
                    print(f"  form 2 subtype routable by page URL: {routed}/{len(items)}")
        print(f"  form {form_id}: " + "  ".join(cells))
    print(f"  all forms, last 7d: {len(recent_all)} rows | {span(recent_all)}")
    if sample:
        print("\n== 4. Submission structure (keys only) ==")
        print("  " + ", ".join(f"{k}:{type(v).__name__}" for k, v in sample.items()))
        fields = sample.get("fields") or []
        if fields:
            print(f"  fields[]: {len(fields)} entries with keys {sorted(fields[0])}")


def prove_filtering(creds, form_id: int, today) -> None:
    print(f"\n== 5. Is the filter really applied? (form {form_id}, compared with unfiltered) ==")
    full = results(creds, form_id)
    total = len(full)
    print(f"  unfiltered: {total} rows | {span(full)}")
    days: dict[str, set[int]] = {}
    for item in full:
        days.setdefault(str(item["created_at"])[:10], set()).add(int(item["result_id"]))
    if len(days) < 2:
        print("  Not enough distinct days to test; try another --baseline-form.")
        return

    def expect(low: str, high: str = "9999") -> set[int]:
        return {i for d, found in days.items() if low <= d <= high for i in found}

    def run(label, filt, expected):
        check(label, results(creds, form_id, {"created_at": filt}), expected, total)

    for n in (7, 30):
        start = (today - timedelta(days=n)).isoformat()
        run(f"from {start} (last {n}d)", {"from": start}, expect(start))
    ordered = sorted(days)
    low, high = ordered[len(ordered) // 3], ordered[len(ordered) // 2]
    run(f"bounded {low}..{high}", {"from": low, "to": high}, expect(low, high))
    busiest = max(ordered, key=lambda d: len(days[d]))
    run(f"single day {busiest}", {"from": busiest, "to": busiest}, days[busiest])
    future = (today + timedelta(days=30)).isoformat()
    run(f"future {future}", {"from": future}, set())

    # Time of day: staging ignores it. Ask for one exact second on the busiest day.
    one = next(i for i in full if str(i["created_at"]).startswith(busiest))
    stamp = datetime.strptime(one["created_at"], TS).strftime(TS)
    got = ids(results(creds, form_id, {"created_at": {"from": stamp, "to": stamp}}))
    exact = ids(i for i in full if i["created_at"] == stamp)
    if len(days[busiest]) == len(exact):
        print("  time-of-day: inconclusive (no day with distinct timestamps)")
    else:
        mode = "honoured" if got == exact else "IGNORED, whole day returned" if got == days[busiest] else "unexpected"
        print(f"  time-of-day: {mode} (returned={len(got)}, exact={len(exact)}, day={len(days[busiest])})")


def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only production WebForms API test")
    parser.add_argument("--connect-only", action="store_true")
    parser.add_argument("--ipv4", action="store_true")
    parser.add_argument("--baseline-form", type=int, default=3, help="small form downloaded unfiltered")
    args = parser.parse_args()
    if args.ipv4:
        original = socket.getaddrinfo
        socket.getaddrinfo = lambda *a, **k: [r for r in original(*a, **k) if r[0] == socket.AF_INET]

    creds = load_credentials()
    print(f"base={creds['PRODUCTION_BASE_URL']}  address_family={'ipv4' if args.ipv4 else 'system'}")
    if not connectivity(creds):
        print("OAuth failed; stopping without further calls.")
        return 1
    if args.connect_only:
        return 0
    today = datetime.now(timezone.utc).date()
    forms(creds)
    recent(creds, today)
    prove_filtering(creds, args.baseline_form, today)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
