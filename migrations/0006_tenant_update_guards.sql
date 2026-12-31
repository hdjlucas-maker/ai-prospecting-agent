-- Prevent updates from bypassing the tenant relationship guards.
CREATE TRIGGER IF NOT EXISTS trg_job_requester_tenant_update
BEFORE UPDATE OF tenant_id, requested_by_user_id ON extraction_jobs
WHEN NOT EXISTS (
  SELECT 1 FROM tenant_users
  WHERE tenant_id = NEW.tenant_id AND user_id = NEW.requested_by_user_id
)
BEGIN
  SELECT RAISE(ABORT, 'job requester is not a member of tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_interaction_tenant_update
BEFORE UPDATE OF tenant_id, lead_id ON lead_interactions
WHEN NOT EXISTS (
  SELECT 1 FROM leads
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id
)
BEGIN
  SELECT RAISE(ABORT, 'interaction lead belongs to another tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_followup_tenant_update
BEFORE UPDATE OF tenant_id, lead_id ON followups
WHEN NOT EXISTS (
  SELECT 1 FROM leads
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id
)
BEGIN
  SELECT RAISE(ABORT, 'follow-up lead belongs to another tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_lead_tenant_immutable
BEFORE UPDATE OF tenant_id ON leads
WHEN NEW.tenant_id <> OLD.tenant_id
BEGIN
  SELECT RAISE(ABORT, 'lead tenant cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS trg_daily_usage_monotonic
BEFORE UPDATE OF jobs_count, leads_count ON daily_usage
WHEN NEW.jobs_count < OLD.jobs_count OR NEW.leads_count < OLD.leads_count
BEGIN
  SELECT RAISE(ABORT, 'daily usage counters cannot decrease');
END;
