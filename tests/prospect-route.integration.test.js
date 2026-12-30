import test from "node:test";
import assert from "node:assert/strict";
import {createHash, randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import worker from "../src/index.js";

const migration = name => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");

function d1Adapter(db) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            sql,
            values,
            async first() { return db.prepare(sql).get(...values) ?? null; },
            async all() { return {results: db.prepare(sql).all(...values)}; },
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

test("rota de prospecção ignora tenant_id do navegador e usa o tenant da sessão", async t => {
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
    INSERT INTO users(id,email,name,password_hash) VALUES
      ('user-a','a@example.test','A','hash'),
      ('user-b','b@example.test','B','hash');
    INSERT INTO tenants(id,name,slug,owner_user_id) VALUES
      ('tenant-a','Tenant A','tenant-a','user-a'),
      ('tenant-b','Tenant B','tenant-b','user-b');
    INSERT INTO tenant_users(tenant_id,user_id,role) VALUES
      ('tenant-a','user-a','owner'),
      ('tenant-b','user-b','owner');
  `);

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("base64url");
  sqlite.prepare("INSERT INTO sessions(id,user_id,token_hash,active_tenant_id,expires_at) VALUES(?,?,?,?,?)")
    .run("session-a","user-a",tokenHash,"tenant-a","2099-01-01T00:00:00Z");

  t.mock.method(globalThis, "fetch", async () => new Response("accepted", {status: 200}));
  const background = [];
  const request = new Request("https://delta.orderly.tec.br/api/prospect", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Origin": "https://delta.orderly.tec.br",
      "Cookie": "__Host-delta_session=" + token,
      "Idempotency-Key": "route-test-0001",
    },
    body: JSON.stringify({
      estado: "RJ",
      cidade: "Duque de Caxias",
      segmento: "Alimentação",
      nicho: "Hamburgueria",
      tenant_id: "tenant-b",
    }),
  });

  const response = await worker.fetch(request, {
    DB: d1Adapter(sqlite),
    N8N_WEBHOOK_SECRET: "test-webhook-secret",
    N8N_WEBHOOK_URL: "https://n8n.example.test/webhook/prospect",
  }, {waitUntil: promise => background.push(promise)});

  assert.equal(response.status, 202);
  await Promise.all(background);
  const job = sqlite.prepare("SELECT tenant_id, requested_by_user_id, state FROM extraction_jobs").get();
  assert.equal(job.tenant_id, "tenant-a");
  assert.equal(job.requested_by_user_id, "user-a");
  assert.equal(job.state, "processing");
  sqlite.close();
});
