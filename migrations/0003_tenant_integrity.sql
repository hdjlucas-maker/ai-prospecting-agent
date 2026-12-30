-- Enforce tenant ownership across related records.
-- This migration adds guards without changing the existing table model.

CREATE TRIGGER IF NOT EXISTS trg_session_active_tenant_insert
BEFORE INSERT ON sessions
WHEN NEW.active_tenant_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1 FROM tenant_users
   WHERE tenant_id = NEW.active_tenant_id AND user_id = NEW.user_id
 )
BEGIN
  SELECT RAISE(ABORT, 'active tenant is not associated with session user');
END;

CREATE TRIGGER IF NOT EXISTS trg_session_active_tenant_update
BEFORE UPDATE OF active_tenant_id, user_id ON sessions
WHEN NEW.active_tenant_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1 FROM tenant_users
   WHERE tenant_id = NEW.active_tenant_id AND user_id = NEW.user_id
 )
BEGIN
  SELECT RAISE(ABORT, 'active tenant is not associated with session user');
END;

CREATE TRIGGER IF NOT EXISTS trg_job_requester_tenant_insert
BEFORE INSERT ON extraction_jobs
WHEN NOT EXISTS (
  SELECT 1 FROM tenant_users
  WHERE tenant_id = NEW.tenant_id AND user_id = NEW.requested_by_user_id
)
BEGIN
  SELECT RAISE(ABORT, 'job requester is not a member of tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_lead_job_tenant_insert
BEFORE INSERT ON leads
WHEN NEW.extraction_job_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1 FROM extraction_jobs
   WHERE id = NEW.extraction_job_id AND tenant_id = NEW.tenant_id
 )
BEGIN
  SELECT RAISE(ABORT, 'lead job belongs to another tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_lead_job_tenant_update
BEFORE UPDATE OF extraction_job_id, tenant_id ON leads
WHEN NEW.extraction_job_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1 FROM extraction_jobs
   WHERE id = NEW.extraction_job_id AND tenant_id = NEW.tenant_id
 )
BEGIN
  SELECT RAISE(ABORT, 'lead job belongs to another tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_interaction_tenant_insert
BEFORE INSERT ON lead_interactions
WHEN NOT EXISTS (
  SELECT 1 FROM leads
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id
)
BEGIN
  SELECT RAISE(ABORT, 'interaction lead belongs to another tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_followup_tenant_insert
BEFORE INSERT ON followups
WHEN NOT EXISTS (
  SELECT 1 FROM leads
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id
)
BEGIN
  SELECT RAISE(ABORT, 'follow-up lead belongs to another tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_usage_limit_insert
BEFORE INSERT ON daily_usage
WHEN NEW.jobs_count > 1 OR NEW.leads_count > 10
BEGIN
  SELECT RAISE(ABORT, 'daily tenant usage limit exceeded');
END;

CREATE TRIGGER IF NOT EXISTS trg_usage_limit_update
BEFORE UPDATE OF jobs_count, leads_count ON daily_usage
WHEN NEW.jobs_count > 1 OR NEW.leads_count > 10
BEGIN
  SELECT RAISE(ABORT, 'daily tenant usage limit exceeded');
END;
