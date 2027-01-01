-- Migration 0009: Lead opportunity score, site_type classification and variable lead quota per search
ALTER TABLE leads ADD COLUMN score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN site_type TEXT;
ALTER TABLE extraction_jobs ADD COLUMN requested_leads INTEGER NOT NULL DEFAULT 10;

DROP TRIGGER IF EXISTS trg_extraction_cycle_leads;
CREATE TRIGGER trg_extraction_cycle_leads
BEFORE INSERT ON extraction_jobs
WHEN
  NOT EXISTS (
    SELECT 1 FROM extraction_jobs
    WHERE tenant_id = NEW.tenant_id
      AND idempotency_key = NEW.idempotency_key
  )
  AND NOT EXISTS (
    SELECT 1 FROM tenant_users tu JOIN users u ON u.id = tu.user_id
    WHERE tu.tenant_id = NEW.tenant_id
      AND LOWER(u.email) = 'hdjlucas@gmail.com'
  )
  AND (
    COALESCE(NEW.requested_leads, 10)
    + COALESCE((
        SELECT SUM(
          CASE WHEN ej.state = 'completed'
            THEN ej.result_count
            ELSE COALESCE(ej.requested_leads, 10)
          END)
        FROM extraction_jobs ej
        WHERE ej.tenant_id = NEW.tenant_id
          AND ej.state != 'failed'
          AND ej.created_at >= COALESCE((
            SELECT CASE
              WHEN s.status = 'active' AND s.current_period_end > strftime('%Y-%m-%dT%H:%M:%fZ','now')
                THEN COALESCE(s.current_period_start,
                  datetime(s.current_period_end,
                    CASE WHEN s.billing_cycle = 'monthly' THEN '-30 days' ELSE '-365 days' END))
              WHEN s.courtesy_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')
                THEN datetime(s.courtesy_until, '-7 days')
              ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now')
            END
            FROM subscriptions s WHERE s.tenant_id = NEW.tenant_id
          ), strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ), 0)
    > COALESCE((
        SELECT CASE
          WHEN s.status = 'active' AND s.current_period_end > strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND s.plan_code = 'annual' THEN 24000
          WHEN s.status = 'active' AND s.current_period_end > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 600
          WHEN s.courtesy_until > strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN 150
          ELSE 0
        END
        FROM subscriptions s WHERE s.tenant_id = NEW.tenant_id
      ), 0)
  )
BEGIN
  SELECT RAISE(ABORT, 'cycle leads limit exceeded');
END;
