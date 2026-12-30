-- Ensure interaction/follow-up actors belong to the same tenant as the lead.
CREATE TRIGGER IF NOT EXISTS trg_interaction_user_tenant_insert
BEFORE INSERT ON lead_interactions
WHEN NOT EXISTS (
  SELECT 1 FROM tenant_users
  WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'interaction user is not a member of tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_interaction_user_tenant_update
BEFORE UPDATE OF tenant_id, user_id ON lead_interactions
WHEN NOT EXISTS (
  SELECT 1 FROM tenant_users
  WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'interaction user is not a member of tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_followup_user_tenant_insert
BEFORE INSERT ON followups
WHEN NOT EXISTS (
  SELECT 1 FROM tenant_users
  WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'follow-up user is not a member of tenant');
END;

CREATE TRIGGER IF NOT EXISTS trg_followup_user_tenant_update
BEFORE UPDATE OF tenant_id, user_id ON followups
WHEN NOT EXISTS (
  SELECT 1 FROM tenant_users
  WHERE tenant_id = NEW.tenant_id AND user_id = NEW.user_id
)
BEGIN
  SELECT RAISE(ABORT, 'follow-up user is not a member of tenant');
END;
