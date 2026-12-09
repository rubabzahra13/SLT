"""Statement month files + change log for Storage prebuilds.

Revision ID: s1t2u3v4w5x6
Revises: c1d2e3f4a5b7
Create Date: 2026-12-09

Tracks one Excel per producer per calendar month in Supabase Storage, and a
lean change log so Send/nightly only rebuilds months that actually changed.
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "s1t2u3v4w5x6"
down_revision: Union[str, Sequence[str], None] = "c1d2e3f4a5b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "statement_month_files",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False, server_default="payroll"),
        sa.Column("producer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("producers.id", ondelete="CASCADE"), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("month", sa.Integer(), nullable=False),
        sa.Column("storage_path", sa.String(length=300), nullable=False),
        sa.Column("filename", sa.String(length=180), nullable=False),
        sa.Column("content_type", sa.String(length=120), nullable=False),
        sa.Column("sha256", sa.String(length=64), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("row_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("teaser_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("is_stale", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("built_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("month >= 1 AND month <= 12", name="ck_statement_month_files_month"),
        sa.UniqueConstraint("kind", "producer_id", "year", "month", name="uq_statement_month_files_slot"),
    )
    op.create_index(
        "ix_statement_month_files_stale",
        "statement_month_files",
        ["kind", "is_stale"],
        postgresql_where=sa.text("is_stale = true"),
    )

    op.create_table(
        "statement_change_log",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False, server_default="payroll"),
        sa.Column("producer_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("producers.id", ondelete="CASCADE"), nullable=True),
        sa.Column("producer_key", sa.String(length=120), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("month", sa.Integer(), nullable=False),
        sa.Column("entry_id", sa.String(length=64), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("month >= 1 AND month <= 12", name="ck_statement_change_log_month"),
    )
    op.create_index(
        "ix_statement_change_log_slot",
        "statement_change_log",
        ["kind", "producer_key", "year", "month"],
    )


def downgrade() -> None:
    op.drop_index("ix_statement_change_log_slot", table_name="statement_change_log")
    op.drop_table("statement_change_log")
    op.drop_index("ix_statement_month_files_stale", table_name="statement_month_files")
    op.drop_table("statement_month_files")
