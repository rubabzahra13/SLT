import uuid

from sqlalchemy import JSON, Column, DateTime, String, func
from sqlalchemy.dialects.postgresql import UUID

from app.core.database import Base


class StatementSend(Base):
    """One payroll statement email that Gmail accepted."""

    __tablename__ = "statement_sends"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    producer_key = Column(String(120), nullable=False)
    # Statement line ids in that email; tells "Sent" rows from "New" ones.
    row_ids = Column(JSON, nullable=False)
    sent_by = Column(String(64), nullable=True)
    sent_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
