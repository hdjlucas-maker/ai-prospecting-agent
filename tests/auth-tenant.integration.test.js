import test from "node:test";
import assert from "node:assert/strict";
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
            sql, values,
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

function request(path, {method = "GET", token, body} = {}) {
  const headers = {Origin: "https://delta.orderly.tec.br"};
  if (token) headers.Cookie = "__Host-delta_session=" + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return new Request("https://delta.orderly.tec.br" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("cadastro, listagem e seleção de tenant persistem na sessão e bloqueiam tenant alheio", async t => {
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
  t.after(() => sqlite.close());

  const env = {DB: d1Adapter(sqlite)};
  const register = await worker.fetch(request("/api/auth/register", {
    method: "POST",
    body: {name: "Pessoa Teste", company: "Empresa A", email: "pessoa@example.test", password: "SenhaForte-2026!"},
  }), env, {waitUntil() {}});
  assert.equal(register.status, 201);
  const cookie = register.headers.get("set-cookie");
  assert.ok(cookie);
  const token = cookie.match(/__Host-delta_session=([^;]+)/)?.[1];
  assert.ok(token);

  const createdUser = await register.json();
  const firstTenant = createdUser.user.tenantId;
  sqlite.prepare("INSERT INTO tenants(id,name,slug,owner_user_id) VALUES(?,?,?,?)")
    .run("tenant-b", "Empresa B", "empresa-b", createdUser.user.id);
  sqlite.prepare("INSERT INTO tenant_users(tenant_id,user_id,role) VALUES(?,?,?)")
    .run("tenant-b", createdUser.user.id, "admin");

  const listed = await worker.fetch(request("/api/auth/tenants", {token}), env, {waitUntil() {}});
  assert.equal(listed.status, 200);
  const listBody = await listed.json();
  assert.deepEqual(listBody.tenants.map(tenant => tenant.id).sort(), [firstTenant, "tenant-b"].sort());
  assert.equal(listBody.activeTenantId, firstTenant);

  const forbidden = await worker.fetch(request("/api/auth/tenant", {
    method: "POST", token, body: {tenantId: "tenant-not-member"},
  }), env, {waitUntil() {}});
  assert.equal(forbidden.status, 403);

  const selected = await worker.fetch(request("/api/auth/tenant", {
    method: "POST", token, body: {tenantId: "tenant-b"},
  }), env, {waitUntil() {}});
  assert.equal(selected.status, 200);
  assert.equal((await selected.json()).activeTenantId, "tenant-b");

  const refreshed = await worker.fetch(request("/api/auth/me", {token}), env, {waitUntil() {}});
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).user.tenantId, "tenant-b");
});
