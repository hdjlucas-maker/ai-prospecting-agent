import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createTestDb } from './helpers/d1.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
const STAGES = ['Novo', 'Contatado', 'Em conversa', 'Qualificado', 'Fechado', 'Desqualificado'];

function applyMigration(db, file) {
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
}

test('o schema aceita as seis etapas do funil em português e notas no lead', () => {
  const { db } = createTestDb();
  const columns = db.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
  assert.ok(columns.includes('notes'));

  db.exec(`INSERT INTO users (id, email, name, google_sub) VALUES ('u1', 'a@example.com', 'A', 'sub-a')`);
  db.exec(`INSERT INTO tenants (id, name, slug, owner_user_id) VALUES ('t1', 'Conta A', 'conta-a', 'u1')`);

  for (const [i, stage] of STAGES.entries()) {
    db.prepare(`INSERT INTO leads (id, tenant_id, business_name, phone, phone_e164, pipeline_stage)
                VALUES (?, 't1', ?, ?, ?, ?)`)
      .run(`l${i}`, `Empresa ${i}`, `2199999000${i}`, `552199999000${i}`, stage);
  }

  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM leads').get().total, 6);
  assert.throws(() => {
    db.prepare(`INSERT INTO leads (id, tenant_id, business_name, phone, phone_e164, pipeline_stage)
                VALUES ('l-invalid', 't1', 'X', '2199999999', '552199999999', 'new')`).run();
  }, /CHECK constraint failed/);
});

test('o schema guarda integridade entre contas e limites diários no D1', () => {
  const { db } = createTestDb();
  const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all().map((r) => r.name);
  for (const name of [
    'trg_session_active_tenant_insert',
    'trg_job_requester_tenant_insert',
    'trg_lead_job_tenant_insert',
    'trg_interaction_user_tenant_insert',
    'trg_extraction_daily_limit',
    'trg_lead_daily_limit',
    'trg_lead_tenant_immutable',
    'trg_daily_usage_monotonic',
  ]) {
    assert.ok(triggers.includes(name), `falta o trigger ${name}`);
  }
});

test('a migration aditiva preserva leads antigos e traduz etapas em inglês', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const baseline = files.filter((f) => f < '0007_');
  for (const file of baseline) applyMigration(db, file);

  db.exec(`INSERT INTO users (id, email, name, google_sub) VALUES ('u1', 'a@example.com', 'A', 'sub-a')`);
  db.exec(`INSERT INTO tenants (id, name, slug, owner_user_id) VALUES ('t1', 'Conta A', 'conta-a', 'u1')`);
  db.exec(`INSERT INTO leads (id, tenant_id, business_name, phone, phone_e164, pipeline_stage)
           VALUES ('l1', 't1', 'Antiga', '21999990001', '5521999990001', 'won')`);

  for (const file of files.filter((f) => f >= '0007_')) applyMigration(db, file);

  const lead = db.prepare('SELECT business_name, pipeline_stage FROM leads WHERE id = ?').get('l1');
  assert.equal(lead.business_name, 'Antiga');
  assert.equal(lead.pipeline_stage, 'Fechado');
  assert.ok(db.prepare('PRAGMA table_info(subscriptions)').all().some((c) => c.name === 'courtesy_until'));
});
