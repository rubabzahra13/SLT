"""Offline tests for OAuth signing, the created_at window, and the results URL."""

from __future__ import annotations

import base64
import hashlib
import hmac
import unittest
import urllib.parse
from datetime import datetime, timezone

from magento_poller.config import ConfigError, PollerConfig, load_config
from magento_poller.wf_request import (
    authorization_header,
    created_at_filter,
    oauth_header,
    results_url,
)

OAUTH_ENV = {
    "WF_BASE": "https://magento.example/rest",
    "WF_CONSUMER_KEY": "ck",
    "WF_CONSUMER_SECRET": "cs",
    "WF_ACCESS_TOKEN": "tk",
    "WF_ACCESS_TOKEN_SECRET": "ts",
    "MAGENTO_INGEST_URL": "https://app.example/api/magento/ingest",
    "MAGENTO_INGEST_SECRET": "s",
    "MAGENTO_POLL_FORM_IDS": "1,2",
}


def _params(header: str) -> dict[str, str]:
    body = header[len("OAuth ") :]
    out = {}
    for part in body.split(", "):
        key, value = part.split("=", 1)
        out[urllib.parse.unquote(key)] = urllib.parse.unquote(value.strip('"'))
    return out


class OAuthHeaderTests(unittest.TestCase):
    def test_signature_matches_independent_computation(self):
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
            f"{urllib.parse.quote(k, safe='~')}={urllib.parse.quote(v, safe='~')}"
            for k, v in sorted(pairs)
        )
        base = "&".join(
            [
                "GET",
                urllib.parse.quote("https://magento.example/rest/V1/webforms/form/1/results", safe="~"),
                urllib.parse.quote(normalized, safe="~"),
            ]
        )
        key = "cs&ts"
        expected = base64.b64encode(hmac.new(key.encode(), base.encode(), hashlib.sha256).digest()).decode()
        self.assertEqual(params["oauth_signature"], expected)
        self.assertEqual(params["oauth_signature_method"], "HMAC-SHA256")
        self.assertEqual(params["oauth_token"], "tk")

    def test_query_change_changes_signature(self):
        base = dict(consumer_key="ck", consumer_secret="cs", token="tk", token_secret="ts", nonce="n", timestamp=1)
        a = oauth_header("GET", "https://m.example/rest/x?filter=%7B%22a%22%3A1%7D", **base)
        b = oauth_header("GET", "https://m.example/rest/x?filter=%7B%22a%22%3A2%7D", **base)
        self.assertNotEqual(_params(a)["oauth_signature"], _params(b)["oauth_signature"])


class WindowTests(unittest.TestCase):
    def test_starts_yesterday_utc(self):
        now = datetime(2026, 12, 1, 0, 7, tzinfo=timezone.utc)
        self.assertEqual(created_at_filter(now), {"created_at": {"from": "2026-11-30"}})

    def test_converts_to_utc_before_taking_date(self):
        # 23:30 on Dec 1 in UTC-5 is 04:30 on Dec 2 UTC; yesterday is then Dec 1.
        tz = timezone(__import__("datetime").timedelta(hours=-5))
        now = datetime(2026, 12, 1, 23, 30, tzinfo=tz)
        self.assertEqual(created_at_filter(now), {"created_at": {"from": "2026-12-01"}})


class UrlTests(unittest.TestCase):
    def test_results_url_encodes_spaces_as_percent20(self):
        url = results_url("https://m.example/rest/", 3, {"created_at": {"from": "2026-11-30"}})
        self.assertEqual(
            url,
            "https://m.example/rest/V1/webforms/form/3/results"
            "?filter=%7B%22created_at%22%3A%7B%22from%22%3A%222026-11-30%22%7D%7D",
        )
        self.assertNotIn("+", url)

    def test_authorization_uses_oauth_when_consumer_key_set(self):
        config = load_config(OAUTH_ENV)
        header = authorization_header(config, "GET", "https://magento.example/rest/V1/x")
        self.assertTrue(header.startswith("OAuth "))

    def test_authorization_falls_back_to_bearer(self):
        env = {k: v for k, v in OAUTH_ENV.items() if not k.startswith("WF_CONSUMER") and k != "WF_ACCESS_TOKEN_SECRET"}
        config = load_config(env)
        self.assertEqual(authorization_header(config, "GET", "https://x/y"), "Bearer tk")


class ConfigOAuthTests(unittest.TestCase):
    def test_oauth_requires_all_four_values(self):
        env = dict(OAUTH_ENV)
        del env["WF_CONSUMER_SECRET"]
        with self.assertRaises(ConfigError):
            load_config(env)

    def test_requires_some_credential(self):
        env = {k: v for k, v in OAUTH_ENV.items() if not k.startswith("WF_")}
        env["WF_BASE"] = "https://magento.example/rest"
        with self.assertRaises(ConfigError):
            load_config(env)


if __name__ == "__main__":
    unittest.main()
