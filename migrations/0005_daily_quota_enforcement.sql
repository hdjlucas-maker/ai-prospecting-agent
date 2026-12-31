-- Enforce daily extraction and lead quotas at the database boundary.
-- Dates are UTC, matching SQLite's date() over the ISO timestamps stored by D1.

CREATE TRIGGER IF NOT EXISTS trg_extraction_daily_limit
BEFORE INSERT ON extraction_jobs
WHEN NOT EXISTS (
  SELECT 1 FROM extraction_jobs
  WHERE tenant_id = NEW.tenant_id
    AND idempotency_key = NEW.idempotency_key
)
AND COALESCE((
  SELECT jobs_count FROM daily_usage
  WHERE tenant_id = NEW.tenant_id AND usage_date = date(NEW.created_at)
), 0) >= 1
BEGIN
  SELECT RAISE(ABORT, 'daily extraction limit exceeded');
END;

CREATE TRIGGER IF NOT EXISTS trg_extraction_daily_usage
AFTER INSERT ON extraction_jobs
BEGIN
  INSERT INTO daily_usage(tenant_id, usage_date, jobs_count, leads_count)
  VALUES (NEW.tenant_id, date(NEW.created_at), 1, 0)
  ON CONFLICT(tenant_id, usage_date)
  DO UPDATE SET jobs_count = daily_usage.jobs_count + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

CREATE TRIGGER IF NOT EXISTS trg_lead_daily_limit
BEFORE INSERT ON leads
WHEN NOT EXISTS (
  SELECT 1 FROM leads
  WHERE tenant_id = NEW.tenant_id AND phone_e164 = NEW.phone_e164
)
AND COALESCE((
  SELECT leads_count FROM daily_usage
  WHERE tenant_id = NEW.tenant_id AND usage_date = date(NEW.created_at)
), 0) >= 10
BEGIN
  SELECT RAISE(ABORT, 'daily lead limit exceeded');
END;

CREATE TRIGGER IF NOT EXISTS trg_lead_daily_usage
AFTER INSERT ON leads
BEGIN
  INSERT INTO daily_usage(tenant_id, usage_date, jobs_count, leads_count)
  VALUES (NEW.tenant_id, date(NEW.created_at), 0, 1)
  ON CONFLICT(tenant_id, usage_date)
  DO UPDATE SET leads_count = daily_usage.leads_count + 1,
                updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;
