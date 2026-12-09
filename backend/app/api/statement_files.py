from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.auth import require_full_access
from app.models.user import User
from app.services import statement_storage as storage

router = APIRouter()

class PrepareStatementFileRequest(BaseModel):
    kind: Literal["payroll", "schedule"]
    producer: str = Field(min_length=1, max_length=120)
    period_key: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    filename: str = Field(min_length=1, max_length=180)
    content_type: Literal[storage.XLSX_MIME, storage.ZIP_MIME]
    size_bytes: int = Field(gt=0, le=storage.MAX_FILE_BYTES)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class PrepareStatementFileResponse(BaseModel):
    path: str
    upload_url: Optional[str] = None
    download_url: Optional[str] = None
    expires_at: Optional[str] = None


class StatementFileLinkRequest(BaseModel):
    path: str = Field(min_length=1, max_length=300)
    filename: str = Field(min_length=1, max_length=180)


class StatementFileLinkResponse(BaseModel):
    download_url: str
    expires_at: str


def _storage_error(exc: Exception) -> HTTPException:
    if isinstance(exc, storage.StorageNotConfigured):
        return HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, storage.NOT_CONFIGURED_DETAIL
        )
    if isinstance(exc, storage.StorageFullError):
        return HTTPException(
            status.HTTP_507_INSUFFICIENT_STORAGE, storage.FULL_DETAIL
        )
    return HTTPException(status.HTTP_502_BAD_GATEWAY, storage.UPSTREAM_DETAIL)


@router.post("/statement-files/prepare", response_model=PrepareStatementFileResponse)
def prepare_statement_file(
    payload: PrepareStatementFileRequest,
    user: User = Depends(require_full_access),
):
    """Reuse an identical stored file, or hand back a signed upload URL."""
    if not storage.is_configured():
        raise _storage_error(storage.StorageNotConfigured())

    path = storage.object_path(
        payload.kind,
        payload.producer,
        payload.period_key,
        payload.sha256,
        payload.content_type,
    )
    try:
        # Content-addressed path: same bytes means the file is already there.
        existing = storage.sign_download(path, payload.filename)
        if existing:
            return PrepareStatementFileResponse(
                path=path,
                download_url=existing,
                expires_at=storage.link_expires_at(),
            )
        return PrepareStatementFileResponse(path=path, upload_url=storage.sign_upload(path))
    except (
        storage.StorageNotConfigured,
        storage.StorageFullError,
        storage.StorageUpstreamError,
    ) as exc:
        raise _storage_error(exc)


@router.post("/statement-files/link", response_model=StatementFileLinkResponse)
def link_statement_file(
    payload: StatementFileLinkRequest,
    user: User = Depends(require_full_access),
):
    """Signed download link for an uploaded file. 404 if the upload never landed."""
    if not storage.is_valid_path(payload.path):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid statement file path.")
    if not storage.is_configured():
        raise _storage_error(storage.StorageNotConfigured())
    try:
        url = storage.sign_download(payload.path, payload.filename)
    except (
        storage.StorageNotConfigured,
        storage.StorageFullError,
        storage.StorageUpstreamError,
    ) as exc:
        raise _storage_error(exc)
    if not url:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            "The statement file did not finish uploading. Nothing was sent.",
        )
    storage.prune_expired_versions(payload.path)
    return StatementFileLinkResponse(download_url=url, expires_at=storage.link_expires_at())
