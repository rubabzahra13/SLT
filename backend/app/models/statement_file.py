import uuid

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import relationship

from app.core.database import Base


class StatementMonthFile(Base):
    """One prebuilt statement Excel per producer × calendar month in Storage."""

    __tablename__ = "statement_month_files"
    __table_args__ = (
        UniqueConstraint("kind", "producer_id", "year", "month", name="uq_statement_month_files_slot"),
        CheckConstraint("month >= 1 AND month <= 12", name="ck_statement_month_files_month"),
    )

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind = Column(String(32), nullable=False, default="payroll")
    producer_id = Column(
        UUID(as_uuid=True),
        ForeignKey("producers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    year = Column(Integer, nullable=False)
    month = Column(Integer, nullable=False)
    storage_path = Column(String(300), nullable=False)
    filename = Column(String(180), nullable=False)
    content_type = Column(String(120), nullable=False)
    sha256 = Column(String(64), nullable=False)
    size_bytes = Column(Integer, nullable=False, default=0)
    row_count = Column(Integer, nullable=False, default=0)
    teaser_json = Column(JSONB, nullable=True)
    is_stale = Column(Boolean, nullable=False, default=False)
    built_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    producer = relationship("Producer")


class StatementChangeLog(Base):
    """Lean touch log so Send/nightly only rebuild months that changed."""

    __tablename__ = "statement_change_log"
    __table_args__ = (
        CheckConstraint("month >= 1 AND month <= 12", name="ck_statement_change_log_month"),
    )

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind = Column(String(32), nullable=False, default="payroll")
    producer_id = Column(
        UUID(as_uuid=True),
        ForeignKey("producers.id", ondelete="CASCADE"),
        nullable=True,
    )
    producer_key = Column(String(120), nullable=False)
    year = Column(Integer, nullable=False)
    month = Column(Integer, nullable=False)
    entry_id = Column(String(64), nullable=False)
    action = Column(String(32), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
