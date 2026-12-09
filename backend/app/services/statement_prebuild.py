"""Monthly statement prebuild + year assemble into Supabase Storage.

Flow:
1. Rebuild one producer × month from a lean DB query when missing/stale.
2. Assemble Jan→end months into one zip per producer (or a multi-producer bundle).
3. Return signed download URLs. Email/Send only after the link exists.
"""
from __future__ import annotations

import hashlib
import logging
from calendar import monthrange
from datetime import date, datetime, timezone
from typing import Any, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.producer import Producer
from app.models.statement_file import StatementChangeLog, StatementMonthFile
from app.services import statement_storage as storage
from app.services.statement_rows import build_month_rows, teaser_rows
from app.services.statement_xlsx import build_payroll_xlsx, zip_files

logger = logging.getLogger(__name__)

KIND_PAYROLL = "payroll"


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _month_label(year: int, month: int) -> str:
    return date(year, month, 1).strftime("%b %Y")


def _period_months(start: date, end: date) -> list[tuple[int, int]]:
    months: list[tuple[int, int]] = []
    y, m = start.year, start.month
    while (y, m) <= (end.year, end.month):
        months.append((y, m))
        if m == 12:
            y, m = y + 1, 1
        else:
            m += 1
    return months


def _finished_months_ytd(today: Optional[date] = None) -> list[tuple[int, int]]:
    today = today or date.today()
    # Finished months of the current year: Jan → last full month.
    last = today.month - 1
    if last < 1:
        return []
    return [(today.year, m) for m in range(1, last + 1)]


def _pack_bytes(excel: bytes, excel_name: str) -> tuple[bytes, str, str]:
    if len(excel) > settings.STATEMENT_ZIP_THRESHOLD_BYTES:
        zipped = zip_files([(excel_name, excel)])
        return zipped, excel_name.rsplit(".", 1)[0] + ".zip", storage.ZIP_MIME
    return excel, excel_name, storage.XLSX_MIME


def _retention_cutoff(
    keep_months: int, today: Optional[date] = None
) -> tuple[int, int]:
    """Oldest (year, month) still kept for the month cache."""
    today = today or date.today()
    keep = max(1, keep_months)
    y, m = today.year, today.month
    for _ in range(keep - 1):
        if m == 1:
            y, m = y - 1, 12
        else:
            m -= 1
    return y, m


def run_storage_retention(
    db: Session,
    *,
    kind: str = KIND_PAYROLL,
    aggressive: bool = False,
) -> dict[str, Any]:
    """Delete old month cache rows/objects and expired assemble zips.

    aggressive=True halves retention (used once after a StorageFullError).
    """
    keep_months = max(1, int(settings.STATEMENT_MONTH_RETENTION_MONTHS))
    assemble_days = max(1, int(settings.STATEMENT_ASSEMBLE_MAX_AGE_DAYS))
    if aggressive:
        keep_months = max(3, keep_months // 2)
        assemble_days = max(7, assemble_days // 2)

    cutoff_y, cutoff_m = _retention_cutoff(keep_months)

    old_rows = (
        db.query(StatementMonthFile)
        .filter(
            StatementMonthFile.kind == kind,
            (
                (StatementMonthFile.year < cutoff_y)
                | (
                    (StatementMonthFile.year == cutoff_y)
                    & (StatementMonthFile.month < cutoff_m)
                )
            ),
        )
        .all()
    )
    paths = [r.storage_path for r in old_rows if r.storage_path]
    removed_objects = storage.delete_objects(paths)
    removed_rows = 0
    for row in old_rows:
        db.delete(row)
        removed_rows += 1
    if removed_rows:
        db.commit()

    producers = db.query(Producer).order_by(Producer.name.asc()).all()
    slugs = [storage.producer_slug(p.name) for p in producers]
    assemble_removed = storage.prune_assemble_orphans(
        max_age_days=assemble_days, producer_slugs=slugs
    )
    return {
        "month_rows_removed": removed_rows,
        "month_objects_removed": removed_objects,
        "assemble_objects_removed": assemble_removed,
        "keep_months": keep_months,
        "assemble_max_age_days": assemble_days,
    }


def _put_resilient(
    db: Session,
    path: str,
    data: bytes,
    content_type: str,
    *,
    kind: str = KIND_PAYROLL,
) -> None:
    """Upload; on storage-full, prune once and retry once."""
    try:
        storage.put_bytes(path, data, content_type)
        return
    except storage.StorageFullError:
        logger.warning("Storage full on upload; running aggressive retention once")
        try:
            run_storage_retention(db, kind=kind, aggressive=True)
        except Exception:
            logger.exception("Retention after storage-full failed")
        storage.put_bytes(path, data, content_type)


def rebuild_month(
    db: Session,
    producer: Producer,
    year: int,
    month: int,
    *,
    kind: str = KIND_PAYROLL,
    force: bool = False,
) -> StatementMonthFile:
    existing = (
        db.query(StatementMonthFile)
        .filter(
            StatementMonthFile.kind == kind,
            StatementMonthFile.producer_id == producer.id,
            StatementMonthFile.year == year,
            StatementMonthFile.month == month,
        )
        .first()
    )
    if existing and not existing.is_stale and not force and existing.storage_path:
        return existing

    rows = build_month_rows(db, producer, year, month)
    period_label = _month_label(year, month)
    excel = build_payroll_xlsx(rows, producer_name=producer.name, period_label=period_label)
    excel_name = f"Payroll_{producer.name.replace(' ', '_')}_{year:04d}-{month:02d}.xlsx"
    data, filename, content_type = _pack_bytes(excel, excel_name)
    digest = _sha(data)
    path = storage.month_object_path(kind, producer.name, year, month, digest, content_type)
    _put_resilient(db, path, data, content_type, kind=kind)

    if existing and existing.storage_path and existing.storage_path != path:
        try:
            storage.delete_objects([existing.storage_path])
        except Exception:
            pass

    if not existing:
        existing = StatementMonthFile(
            kind=kind,
            producer_id=producer.id,
            year=year,
            month=month,
        )
        db.add(existing)

    existing.storage_path = path
    existing.filename = filename
    existing.content_type = content_type
    existing.sha256 = digest
    existing.size_bytes = len(data)
    existing.row_count = len(rows)
    existing.teaser_json = teaser_rows(rows)
    existing.is_stale = False
    existing.built_at = datetime.now(timezone.utc)
    db.flush()

    (
        db.query(StatementChangeLog)
        .filter(
            StatementChangeLog.kind == kind,
            StatementChangeLog.year == year,
            StatementChangeLog.month == month,
            (
                (StatementChangeLog.producer_id == producer.id)
                | (StatementChangeLog.producer_key == producer.name)
            ),
        )
        .delete(synchronize_session=False)
    )
    return existing


def _month_fully_inside(year: int, month: int, start: date, end: date) -> bool:
    first = date(year, month, 1)
    last = date(year, month, monthrange(year, month)[1])
    return first >= start and last <= end


def _normalize_ranges(
    start: date,
    end: date,
    ranges: Optional[list[tuple[date, date]]] = None,
) -> list[tuple[date, date]]:
    if ranges:
        return [(a, b) for a, b in ranges if a <= b]
    return [(start, end)]


def _build_clipped_month_bytes(
    db: Session,
    producer: Producer,
    year: int,
    month: int,
    ranges: list[tuple[date, date]],
    period_label: str,
) -> tuple[bytes, str, int, list[dict[str, Any]]]:
    """Period-scoped workbook for a partial month (does not overwrite month cache)."""
    rows = build_month_rows(db, producer, year, month, ranges=ranges)
    excel = build_payroll_xlsx(rows, producer_name=producer.name, period_label=period_label)
    excel_name = (
        f"Payroll_{producer.name.replace(' ', '_')}_{year:04d}-{month:02d}_partial.xlsx"
    )
    data, filename, _content_type = _pack_bytes(excel, excel_name)
    return data, filename, len(rows), teaser_rows(rows)


def assemble_producer_period(
    db: Session,
    producer: Producer,
    start: date,
    end: date,
    *,
    kind: str = KIND_PAYROLL,
    ranges: Optional[list[tuple[date, date]]] = None,
) -> dict[str, Any]:
    """Ensure months exist (clipped to the period/ranges), zip, upload, return link."""
    active_ranges = _normalize_ranges(start, end, ranges)
    span_start = min(r[0] for r in active_ranges)
    span_end = max(r[1] for r in active_ranges)
    months = _period_months(span_start, span_end)
    period_label = " · ".join(
        f"{a.isoformat()} – {b.isoformat()}" for a, b in active_ranges
    )
    entries: list[tuple[str, bytes]] = []
    teasers: list[dict[str, Any]] = []
    total_rows = 0

    for year, month in months:
        # Full calendar month only reusable when the request is a single contiguous
        # range that covers that whole month (year mode). Gaps force a clipped build.
        contiguous = len(active_ranges) == 1
        if contiguous and _month_fully_inside(year, month, span_start, span_end):
            meta = rebuild_month(db, producer, year, month, kind=kind)
            total_rows += int(meta.row_count or 0)
            if meta.teaser_json and len(teasers) < 5:
                for row in meta.teaser_json:
                    if len(teasers) >= 5:
                        break
                    teasers.append(row)
            if meta.row_count == 0:
                continue
            try:
                month_bytes = storage.get_bytes(meta.storage_path)
            except FileNotFoundError:
                # DB row pointed at a deleted/missing object — rebuild once.
                logger.warning(
                    "Missing month object %s; forcing rebuild", meta.storage_path
                )
                meta.is_stale = True
                db.flush()
                meta = rebuild_month(db, producer, year, month, kind=kind, force=True)
                if meta.row_count == 0 or not meta.storage_path:
                    continue
                month_bytes = storage.get_bytes(meta.storage_path)
            entries.append((meta.filename, month_bytes))
        else:
            data, filename, row_count, month_teaser = _build_clipped_month_bytes(
                db, producer, year, month, active_ranges, period_label
            )
            total_rows += row_count
            for row in month_teaser:
                if len(teasers) >= 5:
                    break
                teasers.append(row)
            if row_count == 0:
                continue
            entries.append((filename, data))

    period_slug = f"{span_start.isoformat()}_to_{span_end.isoformat()}"
    if len(active_ranges) > 1:
        period_slug = "w_" + "_".join(
            f"{a.strftime('%Y%m%d')}_{b.strftime('%Y%m%d')}" for a, b in active_ranges
        )[:48]
    if not entries:
        # Empty statement still ships a tiny workbook so the link always works.
        empty = build_payroll_xlsx(
            [],
            producer_name=producer.name,
            period_label=period_label,
        )
        data, filename, content_type = empty, f"Payroll_{producer.name.replace(' ', '_')}_{period_slug}.xlsx", storage.XLSX_MIME
    elif len(entries) == 1 and entries[0][0].lower().endswith(".xlsx"):
        data, filename, content_type = entries[0][1], entries[0][0], storage.XLSX_MIME
        if len(data) > settings.STATEMENT_ZIP_THRESHOLD_BYTES:
            data = zip_files(entries)
            filename = filename.rsplit(".", 1)[0] + ".zip"
            content_type = storage.ZIP_MIME
    else:
        data = zip_files(entries)
        filename = f"Payroll_{producer.name.replace(' ', '_')}_{period_slug}.zip"
        content_type = storage.ZIP_MIME

    digest = _sha(data)
    path = storage.object_path(
        kind,
        producer.name,
        f"y_{span_start.strftime('%Y%m%d')}_{span_end.strftime('%Y%m%d')}"
        if len(active_ranges) == 1
        else period_slug,
        digest,
        content_type,
    )
    _put_resilient(db, path, data, content_type, kind=kind)
    storage.prune_expired_versions(path)
    url = storage.sign_download(path, filename)
    if not url:
        raise storage.StorageUpstreamError("Assembled file missing after upload")
    db.commit()
    return {
        "producer": producer.name,
        "producer_id": str(producer.id),
        "download_url": url,
        "filename": filename,
        "expires_at": storage.link_expires_at(),
        "mix_count": total_rows,
        "teaser_rows": teasers,
        "path": path,
        "size_bytes": len(data),
    }


def assemble_bundle(
    db: Session,
    producers: list[Producer],
    start: date,
    end: date,
    *,
    kind: str = KIND_PAYROLL,
    ranges: Optional[list[tuple[date, date]]] = None,
) -> dict[str, Any]:
    items = [
        assemble_producer_period(db, p, start, end, kind=kind, ranges=ranges)
        for p in producers
    ]
    if len(items) == 1:
        return {"items": items, "bundle": items[0]}

    entries = []
    for item in items:
        entries.append((item["filename"], storage.get_bytes(item["path"])))
    data = zip_files(entries)
    period_slug = f"{start.isoformat()}_to_{end.isoformat()}"
    filename = f"Payroll_Statements_{period_slug}.zip"
    digest = _sha(data)
    path = storage.object_path(
        kind, "all-producers", f"y_{start.strftime('%Y%m%d')}_{end.strftime('%Y%m%d')}", digest, storage.ZIP_MIME
    )
    _put_resilient(db, path, data, storage.ZIP_MIME, kind=kind)
    storage.prune_expired_versions(path)
    url = storage.sign_download(path, filename)
    if not url:
        raise storage.StorageUpstreamError("Bundle missing after upload")
    return {
        "items": items,
        "bundle": {
            "download_url": url,
            "filename": filename,
            "expires_at": storage.link_expires_at(),
            "size_bytes": len(data),
            "path": path,
            "producer_count": len(items),
        },
    }


def run_month_start_prebuild(db: Session, *, kind: str = KIND_PAYROLL) -> dict[str, Any]:
    months = _finished_months_ytd()
    producers = db.query(Producer).order_by(Producer.name.asc()).all()
    built = 0
    skipped = 0
    failed = 0
    for producer in producers:
        for year, month in months:
            before = (
                db.query(StatementMonthFile)
                .filter(
                    StatementMonthFile.kind == kind,
                    StatementMonthFile.producer_id == producer.id,
                    StatementMonthFile.year == year,
                    StatementMonthFile.month == month,
                    StatementMonthFile.is_stale.is_(False),
                )
                .first()
            )
            if before and before.storage_path:
                skipped += 1
                continue
            try:
                rebuild_month(db, producer, year, month, kind=kind, force=False)
                built += 1
                db.commit()
            except storage.StorageFullError:
                db.rollback()
                failed += 1
                logger.warning(
                    "Month-start prebuild stopped early: storage full (%s %04d-%02d)",
                    producer.name,
                    year,
                    month,
                )
                return {
                    "built": built,
                    "skipped": skipped,
                    "failed": failed,
                    "producers": len(producers),
                    "months": len(months),
                    "stopped_reason": "storage_full",
                }
            except storage.StorageUpstreamError:
                db.rollback()
                failed += 1
                logger.exception(
                    "Month-start prebuild failed for %s %04d-%02d",
                    producer.name,
                    year,
                    month,
                )
    return {
        "built": built,
        "skipped": skipped,
        "failed": failed,
        "producers": len(producers),
        "months": len(months),
    }


def run_nightly_stale_rebuild(db: Session, *, kind: str = KIND_PAYROLL) -> dict[str, Any]:
    retention = run_storage_retention(db, kind=kind, aggressive=False)
    stale = (
        db.query(StatementMonthFile)
        .filter(StatementMonthFile.kind == kind, StatementMonthFile.is_stale.is_(True))
        .all()
    )
    # Also rebuild months that have change-log rows but no file yet.
    log_slots = (
        db.query(
            StatementChangeLog.producer_id,
            StatementChangeLog.producer_key,
            StatementChangeLog.year,
            StatementChangeLog.month,
        )
        .filter(StatementChangeLog.kind == kind)
        .distinct()
        .all()
    )
    rebuilt = 0
    failed = 0

    def _safe_rebuild(producer: Producer, year: int, month: int) -> bool:
        nonlocal rebuilt, failed
        try:
            rebuild_month(db, producer, year, month, kind=kind, force=True)
            rebuilt += 1
            db.commit()
            return True
        except storage.StorageFullError:
            db.rollback()
            failed += 1
            logger.warning(
                "Nightly rebuild stopped early: storage full (%s %04d-%02d)",
                producer.name,
                year,
                month,
            )
            return False
        except storage.StorageUpstreamError:
            db.rollback()
            failed += 1
            logger.exception(
                "Nightly rebuild failed for %s %04d-%02d",
                producer.name,
                year,
                month,
            )
            return True  # keep going for other months

    for row in stale:
        producer = db.query(Producer).filter(Producer.id == row.producer_id).first()
        if not producer:
            continue
        if not _safe_rebuild(producer, row.year, row.month):
            return {"rebuilt": rebuilt, "failed": failed, **retention}

    for producer_id, producer_key, year, month in log_slots:
        producer = None
        if producer_id:
            producer = db.query(Producer).filter(Producer.id == producer_id).first()
        if not producer and producer_key:
            producer = (
                db.query(Producer)
                .filter(Producer.name == producer_key)
                .first()
            )
        if not producer:
            continue
        existing = (
            db.query(StatementMonthFile)
            .filter(
                StatementMonthFile.kind == kind,
                StatementMonthFile.producer_id == producer.id,
                StatementMonthFile.year == year,
                StatementMonthFile.month == month,
            )
            .first()
        )
        if existing and not existing.is_stale:
            continue
        if not _safe_rebuild(producer, year, month):
            return {"rebuilt": rebuilt, "failed": failed, **retention}
    return {"rebuilt": rebuilt, "failed": failed, **retention}
