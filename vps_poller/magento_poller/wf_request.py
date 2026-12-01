"""Magento WebForms request helpers: OAuth 1.0a signing and the created_at window.

Stdlib only. Signing matches the staging test that succeeded: HMAC-SHA256,
query parameters included in the signature, RFC 3986 encoding (spaces as %20).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any

from magento_poller.config import PollerConfig


def _enc(value: object) -> str:
    return urllib.parse.quote(str(value), safe="~")


def oauth_header(
    method: str,
    url: str,
    *,
    consumer_key: str,
    consumer_secret: str,
    token: str,
    token_secret: str,
    nonce: str | None = None,
    timestamp: int | None = None,
) -> str:
    """Build an ``Authorization: OAuth ...`` header for one request."""
    parsed = urllib.parse.urlsplit(url)
    base_url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, "", ""))
    oauth: dict[str, str] = {
        "oauth_consumer_key": consumer_key,
        "oauth_nonce": nonce or secrets.token_hex(16),
        "oauth_signature_method": "HMAC-SHA256",
        "oauth_timestamp": str(timestamp if timestamp is not None else int(time.time())),
        "oauth_token": token,
        "oauth_version": "1.0",
    }
    pairs = list(oauth.items()) + urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    normalized = "&".join(f"{_enc(k)}={_enc(v)}" for k, v in sorted(pairs))
    base_string = "&".join([method.upper(), _enc(base_url), _enc(normalized)])
    key = f"{_enc(consumer_secret)}&{_enc(token_secret)}"
    digest = hmac.new(key.encode(), base_string.encode(), hashlib.sha256).digest()
    oauth["oauth_signature"] = base64.b64encode(digest).decode()
    return "OAuth " + ", ".join(f'{_enc(k)}="{_enc(v)}"' for k, v in sorted(oauth.items()))


def created_at_filter(now: datetime | None = None) -> dict[str, Any]:
    """Open-ended created_at window starting yesterday (UTC).

    The API filters by calendar day only (time of day is ignored), so yesterday
    is the earliest day that still covers late commits and any timezone skew.
    Duplicates are dropped by result_id at ingest.
    """
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    start = current.date() - timedelta(days=1)
    return {"created_at": {"from": start.isoformat()}}


def results_url(base: str, form_id: int, filt: dict[str, Any]) -> str:
    """Results URL with the filter JSON encoded (spaces as %20, matching the signature)."""
    import json

    path = f"{base.rstrip('/')}/V1/webforms/form/{form_id}/results"
    query = urllib.parse.urlencode(
        {"filter": json.dumps(filt, separators=(",", ":"))},
        quote_via=urllib.parse.quote,
    )
    return f"{path}?{query}"


def authorization_header(config: PollerConfig, method: str, url: str) -> str:
    """OAuth when the four consumer/token values are set, otherwise the bearer token."""
    if config.wf_consumer_key:
        return oauth_header(
            method,
            url,
            consumer_key=config.wf_consumer_key,
            consumer_secret=config.wf_consumer_secret,
            token=config.wf_access_token,
            token_secret=config.wf_access_token_secret,
        )
    return f"Bearer {config.wf_access_token}"
