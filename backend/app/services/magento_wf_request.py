"""Magento WebForms request helpers: OAuth 1.0a signing and the created_at window.

Mirrors vps_poller/magento_poller/wf_request.py so the local poller and the VPS
poller send identical requests. Stdlib only.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any, Optional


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
    nonce: Optional[str] = None,
    timestamp: Optional[int] = None,
) -> str:
    """Build an ``Authorization: OAuth ...`` header for one request (HMAC-SHA256)."""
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


def created_at_filter(now: Optional[datetime] = None) -> dict[str, Any]:
    """Open-ended created_at window starting yesterday (UTC).

    The API filters by calendar day only (time of day is ignored), so yesterday is
    the earliest day that covers late commits and timezone skew. Duplicates are
    dropped by result_id at ingest.
    """
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    start = current.date() - timedelta(days=1)
    return {"created_at": {"from": start.isoformat()}}


def results_url(base: str, form_id: int, filt: dict[str, Any]) -> str:
    """Results URL with the filter JSON encoded (spaces as %20, matching the signature)."""
    path = f"{base.rstrip('/')}/V1/webforms/form/{form_id}/results"
    query = urllib.parse.urlencode(
        {"filter": json.dumps(filt, separators=(",", ":"))},
        quote_via=urllib.parse.quote,
    )
    return f"{path}?{query}"


def authorization_header(method: str, url: str, settings: Any) -> str:
    """OAuth when WF_CONSUMER_KEY is set, otherwise the bearer token."""
    consumer_key = (settings.WF_CONSUMER_KEY or "").strip()
    token = (settings.WF_ACCESS_TOKEN or "").strip()
    if consumer_key:
        return oauth_header(
            method,
            url,
            consumer_key=consumer_key,
            consumer_secret=(settings.WF_CONSUMER_SECRET or "").strip(),
            token=token,
            token_secret=(settings.WF_ACCESS_TOKEN_SECRET or "").strip(),
        )
    return f"Bearer {token}"
