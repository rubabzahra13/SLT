"""Offline tests for Magento WebForms OAuth signing, the created_at window, and URLs."""

from __future__ import annotations

import base64
import hashlib
import hmac
import urllib.parse
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from app.services.magento_wf_request import (
    authorization_header,
    created_at_filter,
    oauth_header,
    results_url,
)


def _params(header: str) -> dict[str, str]:
    out = {}
    for part in header[len("OAuth ") :].split(", "):
        key, value = part.split("=", 1)
        out[urllib.parse.unquote(key)] = urllib.parse.unquote(value.strip('"'))
    return out


def test_signature_matches_independent_computation():
    url = "https://magento.example/rest/V1/webforms/form/1/results?filter=%7B%7D"
    header = oauth_header(
        "GET",
        url,
        consumer_key="ck",
        consumer_secret="cs",
        token="tk",
        token_secret="ts",
        nonce="nonce1",
        timestamp=1700000000,
    )
    params = _params(header)
    signed = {k: v for k, v in params.items() if k != "oauth_signature"}
    pairs = list(signed.items()) + [("filter", "{}")]
    normalized = "&".join(
        f"{urllib.parse.quote(k, safe='~')}={urllib.parse.quote(v, safe='~')}" for k, v in sorted(pairs)
    )
    base = "&".join(
        [
            "GET",
            urllib.parse.quote("https://magento.example/rest/V1/webforms/form/1/results", safe="~"),
            urllib.parse.quote(normalized, safe="~"),
        ]
    )
    expected = base64.b64encode(hmac.new(b"cs&ts", base.encode(), hashlib.sha256).digest()).decode()
    assert params["oauth_signature"] == expected
    assert params["oauth_signature_method"] == "HMAC-SHA256"


def test_window_starts_yesterday_utc():
    now = datetime(2026, 12, 1, 0, 7, tzinfo=timezone.utc)
    assert created_at_filter(now) == {"created_at": {"from": "2026-11-30"}}


def test_window_uses_utc_date_not_local():
    local = timezone(timedelta(hours=-5))
    now = datetime(2026, 12, 1, 23, 30, tzinfo=local)  # 04:30 UTC on Dec 2
    assert created_at_filter(now) == {"created_at": {"from": "2026-12-01"}}


def test_results_url_uses_percent20_and_no_plus():
    url = results_url("https://m.example/rest/", 3, {"created_at": {"from": "2026-11-30"}})
    assert url == (
        "https://m.example/rest/V1/webforms/form/3/results"
        "?filter=%7B%22created_at%22%3A%7B%22from%22%3A%222026-11-30%22%7D%7D"
    )
    assert "+" not in url


def test_authorization_oauth_when_consumer_key_set():
    settings = SimpleNamespace(
        WF_CONSUMER_KEY="ck",
        WF_CONSUMER_SECRET="cs",
        WF_ACCESS_TOKEN="tk",
        WF_ACCESS_TOKEN_SECRET="ts",
    )
    assert authorization_header("GET", "https://m.example/rest/V1/x", settings).startswith("OAuth ")


def test_authorization_bearer_fallback():
    settings = SimpleNamespace(WF_CONSUMER_KEY="", WF_CONSUMER_SECRET="", WF_ACCESS_TOKEN="tk", WF_ACCESS_TOKEN_SECRET="")
    assert authorization_header("GET", "https://m.example/rest/V1/x", settings) == "Bearer tk"
