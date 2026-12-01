"""Environment configuration for the VPS Magento poller."""

from __future__ import annotations

import os
from dataclasses import dataclass


class ConfigError(ValueError):
    """Missing or invalid poller configuration."""


@dataclass(frozen=True)
class PollerConfig:
    wf_base: str
    ingest_url: str
    ingest_secret: str
    form_ids: tuple[int, ...]
    batch_size: int
    # Bearer token (legacy). Also the OAuth access token when consumer key is set.
    wf_access_token: str = ""
    # OAuth 1.0a consumer and token secret. When wf_consumer_key is set, requests are signed.
    wf_consumer_key: str = ""
    wf_consumer_secret: str = ""
    wf_access_token_secret: str = ""
    timeout_seconds: int = 120
    max_attempts: int = 4


def _required(source: dict[str, str], name: str) -> str:
    value = (source.get(name) or "").strip()
    if not value:
        raise ConfigError(f"{name} is required")
    return value


def parse_form_ids(raw: str) -> tuple[int, ...]:
    parts = [part.strip() for part in raw.split(",")]
    ids: list[int] = []
    for part in parts:
        if not part:
            continue
        if not part.isdigit():
            raise ConfigError(f"MAGENTO_POLL_FORM_IDS contains invalid id {part!r}")
        form_id = int(part)
        if form_id < 1:
            raise ConfigError(f"MAGENTO_POLL_FORM_IDS contains invalid id {part!r}")
        if form_id not in ids:
            ids.append(form_id)
    if not ids:
        raise ConfigError("MAGENTO_POLL_FORM_IDS must list at least one form id")
    return tuple(ids)


def load_config(environ: dict[str, str] | None = None) -> PollerConfig:
    source = dict(os.environ if environ is None else environ)
    # Match API MAX_INGEST_BATCH_SIZE — keep each Vercel ingest POST small.
    max_batch_size = 25
    batch_raw = (source.get("MAGENTO_BATCH_SIZE") or str(max_batch_size)).strip()
    try:
        batch_size = int(batch_raw)
    except ValueError as exc:
        raise ConfigError("MAGENTO_BATCH_SIZE must be a positive integer") from exc
    if batch_size < 1:
        raise ConfigError("MAGENTO_BATCH_SIZE must be a positive integer")
    if batch_size > max_batch_size:
        batch_size = max_batch_size
    consumer_key = (source.get("WF_CONSUMER_KEY") or "").strip()
    access_token = (source.get("WF_ACCESS_TOKEN") or "").strip()
    if consumer_key:
        # OAuth 1.0a: all four values are needed to sign requests.
        consumer_secret = _required(source, "WF_CONSUMER_SECRET")
        token_secret = _required(source, "WF_ACCESS_TOKEN_SECRET")
        if not access_token:
            raise ConfigError("WF_ACCESS_TOKEN is required with WF_CONSUMER_KEY")
    else:
        if not access_token:
            raise ConfigError("WF_ACCESS_TOKEN is required (or set WF_CONSUMER_KEY for OAuth)")
        consumer_secret = ""
        token_secret = ""
    return PollerConfig(
        wf_base=_required(source, "WF_BASE").rstrip("/"),
        wf_access_token=access_token,
        wf_consumer_key=consumer_key,
        wf_consumer_secret=consumer_secret,
        wf_access_token_secret=token_secret,
        ingest_url=_required(source, "MAGENTO_INGEST_URL"),
        ingest_secret=_required(source, "MAGENTO_INGEST_SECRET"),
        form_ids=parse_form_ids(_required(source, "MAGENTO_POLL_FORM_IDS")),
        batch_size=batch_size,
    )
