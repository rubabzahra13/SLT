import os
import re
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
root_dir = os.path.dirname(backend_dir)

class Settings(BaseSettings):
    PROJECT_NAME: str = "SLT CRM Backend"
    VERSION: str = "0.1.0"
    API_V1_STR: str = "/api"

    # Database
    DATABASE_URL: str = ""
    SUPABASE_DIRECT_CONNECTION_STRING: str = ""

    # CORS
    CORS_ORIGINS: List[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://slt-teal.vercel.app",
        "https://slt-nuzhat-rubab-zahras-projects.vercel.app",
    ]

    # Magento WebForms poller (local process; not started on Vercel).
    MAGENTO_POLL_ENABLED: bool = True
    # 15 minutes: the agreed cadence for the yesterday-onward created_at window.
    MAGENTO_POLL_INTERVAL_SECONDS: int = 900
    # Pause between forms inside one tick so the DB pool can serve user reads.
    MAGENTO_POLL_FORM_GAP_SECONDS: float = 0.75
    MAGENTO_POLL_FORM_IDS: str = "1,2,3,4,5,6,7,8,9,10,11,14"
    WF_BASE: str = "https://staging.powermusiccheer.com/rest"
    WF_ACCESS_TOKEN: str = ""
    # OAuth 1.0a. When WF_CONSUMER_KEY is set, requests are signed with all four values.
    WF_CONSUMER_KEY: str = ""
    WF_CONSUMER_SECRET: str = ""
    WF_ACCESS_TOKEN_SECRET: str = ""
    # Shared secret for Lightsail VPS → POST /api/magento/ingest (not a user token).
    MAGENTO_INGEST_SECRET: str = ""

    # Google OAuth Configuration
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8001/api/pilot2/inboxes/oauth/callback"
    FRONTEND_URL: str = "http://localhost:3000"

    # Supabase Storage for emailed statement files (private bucket, signed links).
    SUPABASE_PROJECT_URL: str = ""
    SUPABASE_SECRET_KEY: str = ""
    STATEMENT_FILES_BUCKET: str = "statement-files"
    STATEMENT_LINK_TTL_DAYS: int = 30
    # Shared secret for Vercel Cron / external schedulers (month-start + nightly).
    # Falls back to CRON_SECRET (Vercel’s default cron bearer).
    STATEMENT_CRON_SECRET: str = ""
    CRON_SECRET: str = ""
    # Zip a single-month Excel when larger than this (bytes).
    STATEMENT_ZIP_THRESHOLD_BYTES: int = 1_048_576
    # Keep month cache files for this many calendar months (older deleted by retention).
    STATEMENT_MONTH_RETENTION_MONTHS: int = 18
    # Drop assemble / Send-Download zips older than this (days).
    STATEMENT_ASSEMBLE_MAX_AGE_DAYS: int = 35

    model_config = SettingsConfigDict(
        env_file=[
            os.path.join(root_dir, ".env"),
            os.path.join(backend_dir, ".env"),
        ],
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @staticmethod
    def _normalize_database_url(url: str) -> str:
        if not url:
            return ""
        if url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql://", 1)

        # Strip accidental driver prefixes so host rewrites stay consistent.
        for prefix in ("postgresql+psycopg2://", "postgresql+psycopg://"):
            if url.startswith(prefix):
                url = "postgresql://" + url[len(prefix) :]
                break

        # Remove surrounding brackets if present in password string
        if "postgresql://" in url and ":[" in url and "]@" in url:
            url = url.replace(":[", ":").replace("]@ ", "@").replace("]@", "@")

        # Convert direct Supabase IPv6-only host to IPv4 pooler host for Vercel/local
        # compatibility. RUNTIME_DATABASE_URL overrides must go through this too -
        # otherwise a direct-host override silently breaks serverless + some networks.
        if "db.fqjwjiltizsjzrinoiwv.supabase.co" in url:
            url = url.replace(
                "db.fqjwjiltizsjzrinoiwv.supabase.co",
                "aws-0-ap-southeast-2.pooler.supabase.com",
            )
            if "postgresql://postgres:" in url:
                url = url.replace(
                    "postgresql://postgres:",
                    "postgresql://postgres.fqjwjiltizsjzrinoiwv:",
                    1,
                )

        # Pin psycopg2: we install psycopg2-binary. Plain postgresql:// can
        # resolve to psycopg v3 on newer SQLAlchemy, which is not in our deps.
        if url.startswith("postgresql://"):
            url = "postgresql+psycopg2://" + url[len("postgresql://") :]

        if "sslmode=" not in url:
            separator = "&" if "?" in url else "?"
            url = f"{url}{separator}sslmode=require"
        return url

    def get_database_url(self) -> str:
        url = self.DATABASE_URL or self.SUPABASE_DIRECT_CONNECTION_STRING
        if not url:
            # Fallback check directly from os.environ
            url = os.getenv("DATABASE_URL") or os.getenv("SUPABASE_DIRECT_CONNECTION_STRING", "")
        return self._normalize_database_url(url)

    def get_runtime_database_url(self) -> str:
        """URL used by the live API engine.

        Prefer Supabase's TRANSACTION pooler (port 6543) over SESSION mode
        (port 5432). Session mode pins one Postgres backend per client for the
        whole connection lifetime and is capped at ~15 clients, which we exhaust
        under uvicorn --reload + a bounded SQLAlchemy pool. Transaction mode
        multiplexes many short, request-scoped connections onto a few backends,
        which is the correct mode for a stateless HTTP API.

        Migrations still use get_database_url() (session/direct) because DDL and
        advisory locks are not safe over the transaction pooler.
        """
        # Explicit override wins as the *source* URL, but still gets normalized
        # (direct → pooler, sslmode, user rewrite) so local scripts can't bypass it.
        override = os.getenv("RUNTIME_DATABASE_URL")
        url = self._normalize_database_url(override) if override else self.get_database_url()
        if not url:
            return url

        # Prefer transaction pooler (6543) over session mode (5432).
        if "pooler.supabase.com:5432" in url:
            url = url.replace("pooler.supabase.com:5432", "pooler.supabase.com:6543", 1)

        # Serverless (Vercel): never keep a direct db.*:5432 runtime URL — it
        # pins backends and exhausts free-tier pools. Normalize already maps our
        # project host → pooler; this catches any leftover direct port.
        if os.getenv("VERCEL") and "db." in url and ".supabase.co:5432" in url:
            import logging

            logging.getLogger(__name__).warning(
                "RUNTIME DB URL still looks like a direct Supabase host on Vercel; "
                "prefer the transaction pooler (:6543)."
            )

        return url

    def get_supabase_url(self) -> str:
        url = (
            self.SUPABASE_PROJECT_URL
            or os.getenv("SUPABASE_URL", "")
            or os.getenv("NEXT_PUBLIC_SUPABASE_URL", "")
        ).strip()
        if url:
            return url.rstrip("/")
        # Same project as the database: derive https://<ref>.supabase.co.
        match = re.search(
            r"(?:postgres\.|db\.)([a-z0-9]{20})(?:[:@.])",
            self.DATABASE_URL or self.SUPABASE_DIRECT_CONNECTION_STRING or "",
        )
        return f"https://{match.group(1)}.supabase.co" if match else ""

    def get_supabase_secret_key(self) -> str:
        return (
            self.SUPABASE_SECRET_KEY
            or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
        ).strip()

settings = Settings()
