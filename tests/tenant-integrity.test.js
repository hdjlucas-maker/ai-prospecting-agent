import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const schema = readFileSync(new URL("../migrations/0001_initial_schema.sql", import.meta.url), "utf8");
const guards = readFileSync(new URL("../migrations/0003_tenant_integrity.sql", import.meta.url), "utf8");
const actorGuards = readFileSync(new URL("../migrations/0004_tenant_actor_integrity.sql", import.meta.url), "utf8");
const quotaGuards = readFileSync(new URL("../migrations/0005_daily_quota_enforcement.sql", import.meta.url), "utf8");
const updateGuards = readFileSync(new URL("../migrations/0006_tenant_update_guards.sql", import.meta.url), "utf8");

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(schema);
  db.exec(guards);
  db.exec(actorGuards);
  db.exec(quotaGuards);
  db.exec(updateGuards);
  db.exec(`
    INSERT INTO users(id,email,name,password_hash) VALUES
      ('u-a','a@example.test','A','hash'),
      ('u-b','b@example.test','B','hash');
    INSERT INTO tenants(id,name,slug,owner_user_id) VALUES
      ('t-a','Tenant A','tenant-a','u-a'),
      ('t-b','Tenant B','tenant-b','u-b');
    INSERT INTO tenant_users(tenant_id,user_id,role) VALUES
      ('t-a','u-a','owner'),
      ('t-b','u-b','owner');
    INSERT INTO extraction_jobs(id,tenant_id,requested_by_user_id,state_code,city,segment,niche,idempotency_key)
      VALUES ('j-a','t-a','u-a','RJ','Duque de Caxias','Alimentação','Hamburgueria','request-a');
    INSERT INTO leads(id,tenant_id,extraction_job_id,business_name,phone,phone_e164)
      VALUES ('l-a','t-a','j-a','Empresa A','21976620148','5521976620148');
  `);
  return db;
}

test("sessão não pode selecionar tenant sem associação do usuário", () => {
  const db = fixture();
  assert.throws(() => db.exec(`
    INSERT INTO sessions(id,user_id,token_hash,active_tenant_id,expires_at)
    VALUES ('s-a','u-a','token-hash','t-b','2099-01-01T00:00:00Z');
  `), /active tenant is not associated/);
  db.close();
});

test("job não pode ser criado em tenant do qual solicitante não participa", () => {
  const db = fixture();
  assert.throws(() => db.exec(`
    INSERT INTO extraction_jobs(id,tenant_id,requested_by_user_id,state_code,city,segment,niche,idempotency_key)
    VALUES ('j-bad','t-b','u-a','RJ','Rio','Serviços','Oficina','request-bad');
  `), /job requester is not a member/);
  db.close();
});

test("interação não pode relacionar lead de outro tenant", () => {
  const db = fixture();
  assert.throws(() => db.exec(`
    INSERT INTO lead_interactions(id,tenant_id,lead_id,user_id,notes)
    VALUES ('i-bad','t-b','l-a','u-b','cross tenant');
  `), /interaction lead belongs to another tenant/);
  db.close();
});

test("follow-up não pode relacionar lead de outro tenant", () => {
  const db = fixture();
  assert.throws(() => db.exec(`
    INSERT INTO followups(id,tenant_id,lead_id,user_id,due_at)
    VALUES ('f-bad','t-b','l-a','u-b','2099-01-01T00:00:00Z');
  `), /follow-up lead belongs to another tenant/);
  db.close();
});

test("cota diária impede segundo job e décimo primeiro lead", () => {
  const db = fixture();
  const day = db.prepare("SELECT date('now') AS day").get().day;
  db.prepare("UPDATE daily_usage SET leads_count=10 WHERE tenant_id='t-a' AND usage_date=?").run(day);

  assert.throws(() => db.exec(`
    INSERT INTO extraction_jobs(id,tenant_id,requested_by_user_id,state_code,city,segment,niche,idempotency_key)
    VALUES ('j-second','t-a','u-a','RJ','Rio','Serviços','Oficina','request-second');
  `), /daily extraction limit exceeded/);

  assert.throws(() => db.exec(`
    INSERT INTO leads(id,tenant_id,extraction_job_id,business_name,phone,phone_e164)
    VALUES ('l-eleven','t-a','j-a','Empresa 11','21976620149','5521976620149');
  `), /daily lead limit exceeded/);
  db.close();
});

test("idempotência impede job duplicado no mesmo tenant", () => {
  const db = fixture();
  assert.throws(() => db.exec(`
    INSERT INTO extraction_jobs(id,tenant_id,requested_by_user_id,state_code,city,segment,niche,idempotency_key)
    VALUES ('j-duplicate','t-a','u-a','RJ','Duque de Caxias','Alimentação','Hamburgueria','request-a');
  `), /UNIQUE constraint failed/);
  db.close();
});


test("interação exige usuário membro do mesmo tenant", () => {
  const db = fixture();
  assert.throws(() => db.exec(`
    INSERT INTO lead_interactions(id,tenant_id,lead_id,user_id,notes)
    VALUES ('i-user-bad','t-a','l-a','u-b','wrong actor');
  `), /interaction user is not a member/);
  db.close();
});

test("follow-up exige usuário membro do mesmo tenant", () => {
  const db = fixture();
  assert.throws(() => db.exec(`
    INSERT INTO followups(id,tenant_id,lead_id,user_id,due_at)
    VALUES ('f-user-bad','t-a','l-a','u-b','2099-01-01T00:00:00Z');
  `), /follow-up user is not a member/);
  db.close();
});


test("atualização não pode mover interação para outro tenant", () => {
  const db = fixture();
  db.exec(`
    INSERT INTO lead_interactions(id,tenant_id,lead_id,user_id,notes)
    VALUES ('i-a','t-a','l-a','u-a','valid');
  `);
  assert.throws(() => db.exec("UPDATE lead_interactions SET tenant_id='t-b' WHERE id='i-a'"), /interaction lead belongs to another tenant/);
  db.close();
});

test("atualização não pode mover lead entre tenants", () => {
  const db = fixture();
  assert.throws(() => db.exec("UPDATE leads SET tenant_id='t-b' WHERE id='l-a'"), /lead tenant cannot be changed/);
  db.close();
});

test("contadores diários não podem ser reduzidos", () => {
  const db = fixture();
  const day = db.prepare("SELECT date('now') AS day").get().day;
  assert.throws(() => db.prepare("UPDATE daily_usage SET leads_count=0 WHERE tenant_id='t-a' AND usage_date=?").run(day), /daily usage counters cannot decrease/);
  db.close();
});
