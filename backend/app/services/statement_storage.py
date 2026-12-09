"""Private Supabase Storage bucket for emailed statement files.

The browser builds the file and uploads it straight to Storage with a signed
upload URL. This module only signs URLs, so API calls stay tiny and I/O-bound
(no file bytes ever pass through the function).
"""
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Optional, Tuple

from app.core.config import settings

logger = logging.getLogger(__name__)

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
ZIP_MIME = "application/zip"
EXTENSION_BY_MIME = {XLSX_MIME: "xlsx", ZIP_MIME: "zip"}
MAX_FILE_BYTES = 50 * 1024 * 1024
UPSTREAM_TIMEOUT_SECONDS = 8
PRUNE_TIMEOUT_SECONDS = 4

STATEMENT_KINDS = ("payroll", "schedule")
_PATH_RE = re.compile(
    r"^(payroll|schedule)/[a-z0-9-]{1,80}/[A-Za-z0-9_-]{1,64}/[0-9a-f]{64}\.(xlsx|zip)$"
)

# Bucket existence is deployment config, not request state: safe to share
# across concurrent invocations on one Fluid instance.
_bucket_ready = False


class StorageNotConfigured(Exception):
    pass


class StorageUpstreamError(Exception):
    pass


class StorageFullError(StorageUpstreamError):
    """Bucket quota / disk / payload limits — caller may prune and retry once."""


FULL_DETAIL = (
    "Statement storage is full. Older files are being cleaned up automatically; "
    "try again in a moment, or download a smaller period."
)
UPSTREAM_DETAIL = "Storage did not respond. Nothing was sent. Try again in a moment."
NOT_CONFIGURED_DETAIL = (
    "Statement file storage is not configured on the server "
    "(SUPABASE_PROJECT_URL / SUPABASE_SECRET_KEY)."
)


def is_configured() -> bool:
    return bool(settings.get_supabase_url() and settings.get_supabase_secret_key())


def _bucket() -> str:
    return settings.STATEMENT_FILES_BUCKET


def link_ttl_seconds() -> int:
    return max(1, settings.STATEMENT_LINK_TTL_DAYS) * 24 * 60 * 60


def link_expires_at() -> str:
    expires = datetime.now(timezone.utc) + timedelta(seconds=link_ttl_seconds())
    return expires.isoformat()


def producer_slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return slug[:80].strip("-") or "producer"


def object_path(kind: str, producer: str, period_key: str, sha256: str, content_type: str) -> str:
    ext = EXTENSION_BY_MIME[content_type]
    return f"{kind}/{producer_slug(producer)}/{period_key}/{sha256}.{ext}"


def month_object_path(kind: str, producer: str, year: int, month: int, sha256: str, content_type: str) -> str:
    """Stable folder for one producer × calendar month (prebuild slot)."""
    return object_path(kind, producer, f"{year:04d}-{month:02d}", sha256, content_type)


def is_valid_path(path: str) -> bool:
    return bool(_PATH_RE.match(path))


def safe_download_filename(filename: str, path: str) -> str:
    ext = path.rsplit(".", 1)[-1]
    stem = filename.rsplit(".", 1)[0] if "." in filename else filename
    stem = re.sub(r"[^A-Za-z0-9._ -]+", "_", stem).strip(" ._") or "Statement"
    return f"{stem[:150]}.{ext}"


def _call(
    method: str,
    route: str,
    payload: Optional[dict] = None,
    extra_headers: Optional[dict] = None,
    timeout: float = UPSTREAM_TIMEOUT_SECONDS,
) -> Tuple[int, Any]:
    base = settings.get_supabase_url()
    key = settings.get_supabase_secret_key()
    if not base or not key:
        raise StorageNotConfigured()

    headers = {"apikey": key}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    if key.startswith("eyJ"):
        # Legacy service_role JWT keys also need the bearer header.
        headers["Authorization"] = f"Bearer {key}"
    if extra_headers:
        headers.update(extra_headers)

    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        f"{base}/storage/v1{route}", data=data, headers=headers, method=method
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        try:
            body = json.loads(raw) if raw else None
        except ValueError:
            body = {"message": raw.decode("utf-8", "replace")[:200]}
        return exc.code, body
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        logger.warning("Supabase Storage %s %s failed: %s", method, route, exc)
        raise StorageUpstreamError(str(exc)) from exc


def _message(body: Any) -> str:
    if isinstance(body, dict):
        return str(body.get("message") or body.get("error") or "")
    return ""


def looks_like_storage_full(status: int, body: Any = None) -> bool:
    """Detect quota / capacity / oversized-object rejections from Storage."""
    if status in (413, 507, 529):
        return True
    message = _message(body).lower()
    if not message:
        return False
    needles = (
        "quota",
        "storage limit",
        "exceeded",
        "insufficient storage",
        "payload too large",
        "entity too large",
        "no space",
        "disk full",
        "capacity",
        "maximum size",
        "file size limit",
    )
    return any(n in message for n in needles)


def raise_for_upload_failure(status: int, body: Any = None) -> None:
    detail = _message(body) or f"Upload failed ({status})"
    if looks_like_storage_full(status, body):
        raise StorageFullError(FULL_DETAIL)
    raise StorageUpstreamError(detail)


def _is_not_found(status: int, body: Any) -> bool:
    if status == 404:
        return True
    if status == 400 and isinstance(body, dict):
        return str(body.get("statusCode")) == "404" or "not found" in _message(body).lower()
    return False


def _quoted(path: str) -> str:
    return urllib.parse.quote(path, safe="/")


def ensure_bucket() -> None:
    global _bucket_ready
    if _bucket_ready:
        return
    status, body = _call(
        "POST",
        "/bucket",
        {
            "id": _bucket(),
            "name": _bucket(),
            "public": False,
            "file_size_limit": MAX_FILE_BYTES,
            "allowed_mime_types": [XLSX_MIME, ZIP_MIME],
        },
    )
    message = _message(body).lower()
    if status == 200 or (status in (400, 409) and ("exist" in message or "duplicate" in message)):
        _bucket_ready = True
        return
    raise StorageUpstreamError(f"Could not create bucket ({status}): {_message(body)}")


def sign_download(path: str, filename: str) -> Optional[str]:
    """Signed download URL, or None when the object is not in Storage."""
    status, body = _call(
        "POST",
        f"/object/sign/{_bucket()}/{_quoted(path)}",
        {"expiresIn": link_ttl_seconds()},
    )
    if _is_not_found(status, body):
        return None
    signed = body.get("signedURL") if isinstance(body, dict) else None
    if status != 200 or not signed:
        raise StorageUpstreamError(f"Could not sign download ({status}): {_message(body)}")
    download_name = urllib.parse.quote(safe_download_filename(filename, path))
    separator = "&" if "?" in signed else "?"
    return f"{settings.get_supabase_url()}/storage/v1{signed}{separator}download={download_name}"


def sign_upload(path: str) -> str:
    """Signed URL the browser PUTs the file to (valid ~2 hours)."""
    route = f"/object/upload/sign/{_bucket()}/{_quoted(path)}"
    status, body = _call("POST", route, extra_headers={"x-upsert": "true"})
    if _is_not_found(status, body):
        ensure_bucket()
        status, body = _call("POST", route, extra_headers={"x-upsert": "true"})
    url = body.get("url") if isinstance(body, dict) else None
    if status != 200 or not url:
        raise StorageUpstreamError(f"Could not sign upload ({status}): {_message(body)}")
    return f"{settings.get_supabase_url()}/storage/v1{url}"


def put_bytes(path: str, data: bytes, content_type: str) -> None:
    """Upload bytes with the service key (prebuild / assemble path)."""
    ensure_bucket()
    base = settings.get_supabase_url()
    key = settings.get_supabase_secret_key()
    if not base or not key:
        raise StorageNotConfigured()
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": content_type,
        "x-upsert": "true",
        "cache-control": "max-age=31536000",
    }
    req = urllib.request.Request(
        f"{base}/storage/v1/object/{_bucket()}/{_quoted(path)}",
        data=data,
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            if resp.status not in (200, 201):
                raise_for_upload_failure(resp.status)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")[:200]
        try:
            body = json.loads(raw) if raw else {"message": raw}
        except ValueError:
            body = {"message": raw}
        raise_for_upload_failure(exc.code, body)
    except StorageFullError:
        raise
    except StorageUpstreamError:
        raise
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise StorageUpstreamError(str(exc)) from exc


def delete_objects(paths: list[str]) -> int:
    """Best-effort delete of object paths. Returns how many were requested."""
    if not paths:
        return 0
    # Storage API accepts batches; keep requests small.
    deleted = 0
    for i in range(0, len(paths), 100):
        chunk = paths[i : i + 100]
        try:
            status, _ = _call(
                "DELETE",
                f"/object/{_bucket()}",
                {"prefixes": chunk},
                timeout=PRUNE_TIMEOUT_SECONDS,
            )
            if status == 200:
                deleted += len(chunk)
        except (StorageUpstreamError, StorageNotConfigured):
            continue
    return deleted


def list_objects(prefix: str, *, limit: int = 100, offset: int = 0) -> list[dict]:
    """List objects under a prefix (best effort)."""
    try:
        status, body = _call(
            "POST",
            f"/object/list/{_bucket()}",
            {
                "prefix": prefix if prefix.endswith("/") or not prefix else f"{prefix}/",
                "limit": limit,
                "offset": offset,
                "sortBy": {"column": "created_at", "order": "asc"},
            },
            timeout=PRUNE_TIMEOUT_SECONDS,
        )
        if status != 200 or not isinstance(body, list):
            return []
        return [item for item in body if isinstance(item, dict)]
    except (StorageUpstreamError, StorageNotConfigured):
        return []


def get_bytes(path: str) -> bytes:
    """Download object bytes with the service key (assemble path)."""
    base = settings.get_supabase_url()
    key = settings.get_supabase_secret_key()
    if not base or not key:
        raise StorageNotConfigured()
    headers = {"apikey": key, "Authorization": f"Bearer {key}"}
    req = urllib.request.Request(
        f"{base}/storage/v1/object/{_bucket()}/{_quoted(path)}",
        headers=headers,
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.read()
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            raise FileNotFoundError(path) from exc
        raw = exc.read().decode("utf-8", "replace")[:200]
        raise StorageUpstreamError(f"Download failed ({exc.code}): {raw}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise StorageUpstreamError(str(exc)) from exc


def prune_expired_versions(path: str) -> int:
    """Best effort: drop older versions of this statement whose links expired."""
    folder, current = path.rsplit("/", 1)
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=link_ttl_seconds() + 86400)
    try:
        status, body = _call(
            "POST",
            f"/object/list/{_bucket()}",
            {
                "prefix": f"{folder}/",
                "limit": 100,
                "offset": 0,
                "sortBy": {"column": "created_at", "order": "asc"},
            },
            timeout=PRUNE_TIMEOUT_SECONDS,
        )
        if status != 200 or not isinstance(body, list):
            return 0
        stale = []
        for item in body:
            name = item.get("name") if isinstance(item, dict) else None
            created = item.get("created_at") if isinstance(item, dict) else None
            if not name or name == current or not created:
                continue
            try:
                created_at = datetime.fromisoformat(str(created).replace("Z", "+00:00"))
            except ValueError:
                continue
            if created_at < cutoff:
                stale.append(f"{folder}/{name}")
        if not stale:
            return 0
        return delete_objects(stale)
    except (StorageUpstreamError, StorageNotConfigured):
        return 0


def is_assemble_period_folder(name: str) -> bool:
    """Period folders for Send/Download assemblies (not YYYY-MM month cache)."""
    return name.startswith("y_") or name.startswith("w_") or "_to_" in name


def prune_assemble_orphans(*, max_age_days: int, producer_slugs: list[str]) -> int:
    """Drop old assemble zips under known producer folders + all-producers."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=max(1, max_age_days))
    slugs = list(dict.fromkeys([*(producer_slugs or []), "all-producers"]))
    removed = 0
    for kind in STATEMENT_KINDS:
        for slug in slugs:
            # List top-level folders under kind/slug/
            folders = list_objects(f"{kind}/{slug}", limit=100, offset=0)
            for folder in folders:
                name = str(folder.get("name") or "").rstrip("/")
                if not name or not is_assemble_period_folder(name):
                    continue
                # Folder entries may lack created_at; list files inside.
                prefix = f"{kind}/{slug}/{name}"
                files = list_objects(prefix, limit=100, offset=0)
                stale_paths: list[str] = []
                for item in files:
                    file_name = item.get("name")
                    created = item.get("created_at")
                    if not file_name:
                        continue
                    if created:
                        try:
                            created_at = datetime.fromisoformat(
                                str(created).replace("Z", "+00:00")
                            )
                        except ValueError:
                            created_at = None
                        if created_at and created_at >= cutoff:
                            continue
                    stale_paths.append(f"{prefix}/{file_name}")
                removed += delete_objects(stale_paths)
    return removed
