"""Statement file routes: sign-only Storage calls, graceful errors (no live HTTP)."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.statement_files import (
    PrepareStatementFileRequest,
    StatementFileLinkRequest,
    link_statement_file,
    prepare_statement_file,
)
from app.models.user import User
from app.services import statement_storage as storage

SHA = "a" * 64
USER = User(name="Megan", email="megan@soundslikethat.com", access_level="Full Access", is_active=True)


def _prepare(**overrides) -> PrepareStatementFileRequest:
    payload = {
        "kind": "payroll",
        "producer": "Casey [scale]",
        "period_key": "y_20260101_20261209",
        "filename": "Payroll_Statement_Casey_2026-12-09.zip",
        "content_type": storage.ZIP_MIME,
        "size_bytes": 2048,
        "sha256": SHA,
    }
    payload.update(overrides)
    return PrepareStatementFileRequest(**payload)


def test_object_path_is_content_addressed_and_valid():
    path = storage.object_path("payroll", "Casey [scale]", "y_20260101_20261209", SHA, storage.ZIP_MIME)
    assert path == f"payroll/casey-scale/y_20260101_20261209/{SHA}.zip"
    assert storage.is_valid_path(path)
    assert not storage.is_valid_path("payroll/../secrets.zip")
    assert not storage.is_valid_path(f"other/casey/y_1/{SHA}.zip")


def test_safe_download_filename_matches_stored_extension():
    path = f"payroll/casey/y_1/{SHA}.zip"
    assert storage.safe_download_filename("Payroll Statement/Casey.xlsx", path) == "Payroll Statement_Casey.zip"
    assert storage.safe_download_filename("../..", path) == "Statement.zip"


def test_prepare_rejects_oversized_or_bad_hash():
    with pytest.raises(ValidationError):
        _prepare(size_bytes=storage.MAX_FILE_BYTES + 1)
    with pytest.raises(ValidationError):
        _prepare(sha256="not-a-hash")
    with pytest.raises(ValidationError):
        _prepare(content_type="text/html")


def test_prepare_reuses_existing_file_without_upload():
    with patch.object(storage, "is_configured", return_value=True), patch.object(
        storage, "sign_download", return_value="https://cdn/signed?token=t"
    ) as sign_download, patch.object(storage, "sign_upload") as sign_upload:
        result = prepare_statement_file(_prepare(), USER)
    assert result.download_url == "https://cdn/signed?token=t"
    assert result.upload_url is None
    assert result.expires_at
    sign_download.assert_called_once()
    sign_upload.assert_not_called()


def test_prepare_returns_upload_url_for_new_file():
    with patch.object(storage, "is_configured", return_value=True), patch.object(
        storage, "sign_download", return_value=None
    ), patch.object(storage, "sign_upload", return_value="https://up/signed?token=u"):
        result = prepare_statement_file(_prepare(), USER)
    assert result.upload_url == "https://up/signed?token=u"
    assert result.download_url is None
    assert result.path.endswith(f"/{SHA}.zip")


def test_prepare_not_configured_is_503():
    with patch.object(storage, "is_configured", return_value=False):
        with pytest.raises(HTTPException) as exc_info:
            prepare_statement_file(_prepare(), USER)
    assert exc_info.value.status_code == 503


def test_prepare_upstream_failure_is_502():
    with patch.object(storage, "is_configured", return_value=True), patch.object(
        storage, "sign_download", side_effect=storage.StorageUpstreamError("timeout")
    ):
        with pytest.raises(HTTPException) as exc_info:
            prepare_statement_file(_prepare(), USER)
    assert exc_info.value.status_code == 502


def test_prepare_storage_full_is_507():
    with patch.object(storage, "is_configured", return_value=True), patch.object(
        storage, "sign_download", return_value=None
    ), patch.object(
        storage,
        "sign_upload",
        side_effect=storage.StorageFullError(storage.FULL_DETAIL),
    ):
        with pytest.raises(HTTPException) as exc_info:
            prepare_statement_file(_prepare(), USER)
    assert exc_info.value.status_code == 507
    assert "full" in str(exc_info.value.detail).lower()


def test_looks_like_storage_full_detects_quota_messages():
    assert storage.looks_like_storage_full(413)
    assert storage.looks_like_storage_full(507)
    assert storage.looks_like_storage_full(400, {"message": "Storage quota exceeded"})
    assert not storage.looks_like_storage_full(500, {"message": "timeout"})
    with pytest.raises(storage.StorageFullError):
        storage.raise_for_upload_failure(413, {"message": "Payload too large"})


def test_link_requires_uploaded_object():
    path = f"payroll/casey-scale/y_20260101_20261209/{SHA}.zip"
    request = StatementFileLinkRequest(path=path, filename="Payroll.zip")
    with patch.object(storage, "is_configured", return_value=True), patch.object(
        storage, "sign_download", return_value=None
    ):
        with pytest.raises(HTTPException) as exc_info:
            link_statement_file(request, USER)
    assert exc_info.value.status_code == 404


def test_link_signs_and_prunes_best_effort():
    path = f"payroll/casey-scale/y_20260101_20261209/{SHA}.zip"
    request = StatementFileLinkRequest(path=path, filename="Payroll.zip")
    with patch.object(storage, "is_configured", return_value=True), patch.object(
        storage, "sign_download", return_value="https://cdn/signed?token=t"
    ), patch.object(storage, "prune_expired_versions", return_value=0) as prune:
        result = link_statement_file(request, USER)
    assert result.download_url == "https://cdn/signed?token=t"
    prune.assert_called_once_with(path)


def test_link_rejects_foreign_paths():
    request = StatementFileLinkRequest(path="payroll/../../etc/passwd", filename="x.zip")
    with pytest.raises(HTTPException) as exc_info:
        link_statement_file(request, USER)
    assert exc_info.value.status_code == 400
