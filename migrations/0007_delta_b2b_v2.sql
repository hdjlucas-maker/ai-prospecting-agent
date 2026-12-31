-- Delta B2B v2: etapas do funil em português, notas do lead e cortesia do Painel Master.
-- Rebuild aditivo da tabela leads preservando linhas existentes e traduzindo etapas antigas.
PRAGMA foreign_keys = OFF;

-- Remover temporariamente gatilhos de tabelas filhas que referenciam leads.
DROP TRIGGER IF EXISTS trg_interaction_tenant_insert;
DROP TRIGGER IF EXISTS trg_interaction_tenant_update;
DROP TRIGGER IF EXISTS trg_followup_tenant_insert;
DROP TRIGGER IF EXISTS trg_followup_tenant_update;

CREATE TABLE IF NOT EXISTS leads_v2 (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  extraction_job_id TEXT REFERENCES extraction_jobs(id) ON DELETE SET NULL,
  business_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  phone_e164 TEXT NOT NULL,
  city TEXT,
  state_code TEXT,
  segment TEXT,
  niche TEXT,
  address TEXT,
  website_url TEXT,
  instagram_url TEXT,
  menu_url TEXT,
  rating REAL,
  review_count INTEGER,
  digital_gap TEXT,
  pitch TEXT,
  whatsapp_url TEXT,
  notes TEXT,
  pipeline_stage TEXT NOT NULL DEFAULT 'Novo'
    CHECK (pipeline_stage IN ('Novo','Contatado','Em conversa','Qualificado','Fechado','Desqualificado')),
  estimated_value_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_value_cents >= 0),
  next_followup_at TEXT,
  source TEXT NOT NULL DEFAULT 'google_maps',
  source_payload_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tenant_id, phone_e164)
);

INSERT INTO leads_v2 (
  id, tenant_id, extraction_job_id, business_name, phone, phone_e164,
  city, state_code, segment, niche, address, website_url, instagram_url,
  menu_url, rating, review_count, digital_gap, pitch, whatsapp_url, notes,
  pipeline_stage, estimated_value_cents, next_followup_at, source,
  source_payload_json, created_at, updated_at
)
SELECT
  id, tenant_id, extraction_job_id, business_name, phone, phone_e164,
  city, state_code, segment, niche, address, website_url, instagram_url,
  menu_url, rating, review_count, digital_gap, pitch, NULL, NULL,
  CASE pipeline_stage
    WHEN 'new' THEN 'Novo'
    WHEN 'contacted' THEN 'Contatado'
    WHEN 'negotiation' THEN 'Em conversa'
    WHEN 'proposal' THEN 'Qualificado'
    WHEN 'won' THEN 'Fechado'
    WHEN 'lost' THEN 'Desqualificado'
    ELSE 'Novo'
  END,
  0, next_followup_at, source, source_payload_json, created_at, updated_at
FROM leads;

DROP TABLE leads;
ALTER TABLE leads_v2 RENAME TO leads;

-- Recriar guardas vinculadas à tabela leads (DROP TABLE remove seus triggers).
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

CREATE TRIGGER IF NOT EXISTS trg_lead_tenant_immutable
BEFORE UPDATE OF tenant_id ON leads
WHEN NEW.tenant_id <> OLD.tenant_id
BEGIN
  SELECT RAISE(ABORT, 'lead tenant cannot be changed');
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

CREATE TRIGGER IF NOT EXISTS trg_interaction_tenant_update
BEFORE UPDATE OF tenant_id, lead_id ON lead_interactions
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

CREATE TRIGGER IF NOT EXISTS trg_followup_tenant_update
BEFORE UPDATE OF tenant_id, lead_id ON followups
WHEN NOT EXISTS (
  SELECT 1 FROM leads
  WHERE id = NEW.lead_id AND tenant_id = NEW.tenant_id
)
BEGIN
  SELECT RAISE(ABORT, 'follow-up lead belongs to another tenant');
END;

CREATE INDEX IF NOT EXISTS idx_leads_tenant_stage ON leads(tenant_id, pipeline_stage, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_tenant_name ON leads(tenant_id, business_name);

ALTER TABLE subscriptions ADD COLUMN courtesy_until TEXT;

CREATE TABLE IF NOT EXISTS courtesy_grants (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  granted_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  days INTEGER NOT NULL DEFAULT 7 CHECK (days = 7),
  previous_period_end TEXT,
  new_period_end TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_courtesy_tenant_created ON courtesy_grants(tenant_id, created_at DESC);

PRAGMA foreign_keys = ON;
