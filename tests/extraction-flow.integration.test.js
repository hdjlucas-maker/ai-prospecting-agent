import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {claimExtractionJob, createExtractionJob, persistExtractionResults} from "../src/extraction-jobs.js";

const migration = name => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");

function d1Adapter(db) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            sql,
            values,
            async first() {
              return db.prepare(sql).get(...values) ?? null;
            },
            async all() {
              return {results: db.prepare(sql).all(...values)};
            },
            async run() {
              const result = db.prepare(sql).run(...values);
              return {meta: {changes: Number(result.changes)}};
            },
          };
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map(statement => {
          const result = db.prepare(statement.sql).run(...statement.values);
          return {meta: {changes: Number(result.changes)}};
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  for (const file of [
    "0001_initial_schema.sql",
    "0002_auth_rate_limits.sql",
    "0003_tenant_integrity.sql",
    "0004_tenant_actor_integrity.sql",
    "0005_daily_quota_enforcement.sql",
    "0006_tenant_update_guards.sql",
  ]) sqlite.exec(migration(file));

  sqlite.exec(`
    INSERT INTO users(id,email,name,password_hash)
    VALUES ('user-a','a@example.test','A','hash');
    INSERT INTO tenants(id,name,slug,owner_user_id)
    VALUES ('tenant-a','Tenant A','tenant-a','user-a');
    INSERT INTO tenant_users(tenant_id,user_id,role)
    VALUES ('tenant-a','user-a','owner');
  `);
  return {sqlite, db: d1Adapter(sqlite)};
}

test("fluxo real D1: cria job, reivindica, persiste leads e aceita callback repetido", async () => {
  const {sqlite, db} = fixture();
  const created = await createExtractionJob(db, {
    tenantId: "tenant-a",
    requestedByUserId: "user-a",
    stateCode: "RJ",
    city: "Duque de Caxias",
    segment: "Alimentação",
    niche: "Hamburgueria",
    idempotencyKey: "integration-001",
  });
  assert.equal(created.ok, true);
  assert.equal(created.created, true);

  const claimed = await claimExtractionJob(db, "tenant-a", created.job.id);
  assert.equal(claimed.claimed, true);

  const callback = {
    businessName: "Hamburgueria Teste",
    phone: "+55 (21) 97662-0148",
    website: "https://example.test",
    message: "Olá, podemos conversar?",
  };
  const result = await persistExtractionResults(db, created.job.id, [callback, callback]);
  assert.equal(result.ok, true);
  assert.equal(result.inserted, 1);
  assert.equal(result.job.state, "completed");

  const repeated = await persistExtractionResults(db, created.job.id, [callback]);
  assert.equal(repeated.ok, true);
  assert.equal(repeated.duplicate, true);

  const leadRows = sqlite.prepare("SELECT tenant_id, phone_e164, pitch FROM leads").all();
  assert.equal(leadRows.length, 1);
  assert.equal(leadRows[0].tenant_id, "tenant-a");
  assert.equal(leadRows[0].phone_e164, "5521976620148");
  assert.equal(leadRows[0].pitch, "Olá, podemos conversar?");

  const usage = sqlite.prepare("SELECT jobs_count, leads_count FROM daily_usage WHERE tenant_id='tenant-a'").get();
  assert.equal(usage.jobs_count, 1);
  assert.equal(usage.leads_count, 1);
  sqlite.close();
});

test("callback não consegue escolher outro tenant nem job de outro estado", async () => {
  const {sqlite, db} = fixture();
  const created = await createExtractionJob(db, {
    tenantId: "tenant-a",
    requestedByUserId: "user-a",
    stateCode: "RJ",
    city: "Rio",
    segment: "Serviços",
    niche: "Oficina",
    idempotencyKey: "integration-002",
  });
  const result = await persistExtractionResults(db, created.job.id, []);
  assert.deepEqual(result, {ok: false, code: "INVALID_STATE"});
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM leads").get().count, 0);
  sqlite.close();
});


test("callback ignora itens nulos sem interromper o fechamento do job", async () => {
  const {sqlite, db} = fixture();
  const created = await createExtractionJob(db, {
    tenantId: "tenant-a",
    requestedByUserId: "user-a",
    stateCode: "RJ",
    city: "Rio",
    segment: "Serviços",
    niche: "Oficina",
    idempotencyKey: "integration-003",
  });
  await claimExtractionJob(db, "tenant-a", created.job.id);
  const result = await persistExtractionResults(db, created.job.id, [null]);
  assert.equal(result.ok, true);
  assert.equal(result.inserted, 0);
  assert.equal(result.job.state, "completed");
  sqlite.close();
});
