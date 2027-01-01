-- Migration 0008: Cycle-based quotas (Monthly: 60 jobs / 600 leads, Annual: 2400 jobs / 24000 leads, Master: 100000 / 1000000)

DROP TRIGGER IF EXISTS trg_usage_limit_insert;
DROP TRIGGER IF EXISTS trg_usage_limit_update;
DROP TRIGGER IF EXISTS trg_extraction_daily_limit;
DROP TRIGGER IF EXISTS trg_lead_daily_limit;

CREATE TRIGGER trg_usage_limit_insert
BEFORE INSERT ON daily_usage
WHEN NEW.jobs_count > 100000 OR NEW.leads_count > 1000000
BEGIN
  SELECT RAISE(ABORT, 'daily tenant usage limit exceeded');
END;

CREATE TRIGGER trg_usage_limit_update
BEFORE UPDATE OF jobs_count, leads_count ON daily_usage
WHEN NEW.jobs_count > 100000 OR NEW.leads_count > 1000000
BEGIN
  SELECT RAISE(ABORT, 'daily tenant usage limit exceeded');
END;

CREATE TRIGGER trg_extraction_cycle_limit
BEFORE INSERT ON extraction_jobs
WHEN NOT EXISTS (
  SELECT 1 FROM extraction_jobs
  WHERE tenant_id = NEW.tenant_id
    AND idempotency_key = NEW.idempotency_key
)
AND NOT EXISTS (
  SELECT 1 FROM tenant_users tu JOIN users u ON u.id = tu.user_id
  WHERE tu.tenant_id = NEW.tenant_id AND LOWER(u.email) = 'hdjlucas@gmail.com'
)
AND (
  SELECT COUNT(*) FROM extraction_jobs ej
  WHERE ej.tenant_id = NEW.tenant_id
    AND ej.state != 'failed'
    AND ej.created_at >= COALESCE((
      SELECT CASE
        WHEN s.status = 'active' AND s.current_period_end > strftime('%Y-%m-%dT%H:%M:%fZ','now')
          THEN COALESCE(s.current_period_start, datetime(s.current_period_end, '-365 days'))
        WHEN s.courtesy_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')
          THEN datetime(s.courtesy_until, '-7 days')
        ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now')
      END
      FROM subscriptions s WHERE s.tenant_id = NEW.tenant_id
    ), strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) >= COALESCE((
  SELECT CASE
    WHEN s.status = 'active' AND s.current_period_end > strftime('%Y-%m-%dT%H:%M:%fZ','now') AND s.plan_code = 'annual' THEN 2400
    WHEN s.status = 'active' AND s.current_period_end > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 60
    WHEN s.courtesy_until > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 15
    ELSE 0
  END
  FROM subscriptions s WHERE s.tenant_id = NEW.tenant_id
), 0)
BEGIN
  SELECT RAISE(ABORT, 'cycle extraction limit exceeded');
END;
