"""Statement sends: one row per payroll statement email.

Revision ID: t2u3v4w5x6y7
Revises: s1t2u3v4w5x6
Create Date: 2026-12-10
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "t2u3v4w5x6y7"
down_revision: Union[str, Sequence[str], None] = "s1t2u3v4w5x6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    # A local server may have created the table already (create_all on startup).
    if not sa.inspect(bind).has_table("statement_sends"):
        op.create_table(
            "statement_sends",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
            sa.Column("producer_key", sa.String(length=120), nullable=False),
            sa.Column("row_ids", sa.JSON(), nullable=False),
            sa.Column("sent_by", sa.String(length=64), nullable=True),
            sa.Column(
                "sent_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
        )
    if bind.dialect.name == "postgresql":
        # No policies: only the backend's own connection can read it.
        op.execute("ALTER TABLE statement_sends ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("statement_sends")
