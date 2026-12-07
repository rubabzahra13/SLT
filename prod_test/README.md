# Production test deployment (branch `prod-test` only)

Separate Supabase project + separate Vercel project. Staging is not touched.
Never merge this branch into `main`: `vercel.json` here schedules the production sync.

## 1. Database

Create a new Supabase project (US West, Oregon; `vercel.json` runs functions in `pdx1` to match). Copy staging's `public` schema
and data into it, using the **session pooler** (port 5432) connection strings.
Needs `pg_dump`/`psql` at least as new as the Supabase Postgres version.

```bash
pg_dump "$STAGING_DB_URL" --schema=public --no-owner --no-privileges -f staging.sql
psql "$PRODTEST_DB_URL" -f staging.sql     # "schema public already exists" is harmless
rm staging.sql                             # contains real data and tokens
```

Then run this in the **new** project's SQL editor. Check the project name first.

```sql
TRUNCATE payroll_addons, mtd_records, orders;  -- add-ons reference the other two
DELETE FROM email_connections;                 -- so the test portal cannot send email
DROP TABLE IF EXISTS magento_poll_state;       -- sync restarts from the import date
```

## 2. Vercel project

New project from this repo. Set **Production Branch = `prod-test`** (cron jobs run only
on production deployments). Environment variables:

| Name | Value |
|------|-------|
| `DATABASE_URL` | new project's pooler connection string |
| `FRONTEND_URL` | the new project's URL |
| `WF_BASE` | `PRODUCTION_BASE_URL` from `.env` |
| `WF_CONSUMER_KEY` / `WF_CONSUMER_SECRET` | `PRODUCTION_CONSUMER_*` |
| `WF_ACCESS_TOKEN` / `WF_ACCESS_TOKEN_SECRET` | `PRODUCTION_ACCESS_TOKEN*` |
| `CRON_SECRET` | new random string (`openssl rand -hex 32`) |
| `MAGENTO_IMPORT_AFTER` | leave unset until step 3 passes |

Do **not** set `MAGENTO_INGEST_SECRET` (keeps the VPS ingest route off) or the
`GOOGLE_*` values (keeps Gmail off).

## 3. Check Vercel can reach production (writes nothing)

```bash
curl -H "Authorization: Bearer $CRON_SECRET" "https://<new-domain>/api/magento/cron?dry_run=true"
```

Expect `"ok": true`, `"source": "powermusiccheer.com"` and a count per form.

## 4. Start syncing

Set `MAGENTO_IMPORT_AFTER=YYYY-MM-DD` and redeploy. The cron runs every 15 minutes;
the same URL without `?dry_run=true` runs it immediately. Check Project > Cron Jobs
and the function logs.

- An earlier or later date restarts every form from that date.
- After flushing orders, also drop `magento_poll_state`, or old orders will not return.
- A run stops starting new forms after 240s; the rest go first next time.
