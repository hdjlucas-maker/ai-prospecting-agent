import test from "node:test";
import assert from "node:assert/strict";
import {
  claimExtractionJob,
  completeExtractionJob,
  createExtractionJob,
  failExtractionJob,
} from "../src/extraction-jobs.js";

function fakeDb(results) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              calls.push({sql, values});
              return results.shift() ?? null;
            },
          };
        },
      };
    },
  };
}

const input = {
  tenantId: "tenant-a",
  requestedByUserId: "user-a",
  stateCode: "rj",
  city: "Duque de Caxias",
  segment: "Alimentação",
  niche: "Hamburgueria",
  idempotencyKey: "request-123",
};

test("não aceita criação sem tenant e solicitante confiáveis", async () => {
  const db = fakeDb([]);
  const result = await createExtractionJob(db, {...input, tenantId: ""});
  assert.deepEqual(result, {ok: false, code: "INVALID_REQUEST"});
  assert.equal(db.calls.length, 0);
});

test("cria job com escopo tenant e chave de idempotência", async () => {
  const job = {
    id: "job-a", tenant_id: "tenant-a", requested_by_user_id: "user-a",
    state_code: "RJ", city: "Duque de Caxias", segment: "Alimentação",
    niche: "Hamburgueria", idempotency_key: "request-123", state: "queued",
  };
  const db = fakeDb([job]);
  const result = await createExtractionJob(db, input);
  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(result.job.id, "job-a");
  assert.match(db.calls[0].sql, /ON CONFLICT\(tenant_id, idempotency_key\) DO NOTHING/);
  assert.equal(db.calls[0].values[1], "tenant-a");
  assert.equal(db.calls[0].values[2], "user-a");
});

test("repetição idempotente retorna o job existente sem criar outro", async () => {
  const job = {
    id: "job-a", tenant_id: "tenant-a", requested_by_user_id: "user-a",
    state_code: "RJ", city: "Duque de Caxias", segment: "Alimentação",
    niche: "Hamburgueria", idempotency_key: "request-123", state: "queued",
  };
  const db = fakeDb([null, job]);
  const result = await createExtractionJob(db, input);
  assert.equal(result.ok, true);
  assert.equal(result.created, false);
  assert.equal(result.retry, false);
  assert.equal(result.job.id, "job-a");
  assert.match(db.calls[1].sql, /WHERE tenant_id = \? AND idempotency_key = \?/);
});

test("job com falha pode ser reencaminhado com a mesma chave sem criar outro job", async () => {
  const failed = {
    id: "job-a", tenant_id: "tenant-a", requested_by_user_id: "user-a",
    state_code: "RJ", city: "Duque de Caxias", segment: "Alimentação",
    niche: "Hamburgueria", idempotency_key: "request-123", state: "failed",
  };
  const queued = {...failed, state: "queued", error_message: null};
  const calls = [];
  const db = {
    calls,
    prepare(sql) {
      return {bind(...values) {
        return {async first() {
          calls.push({sql, values});
          if (sql.includes("INSERT INTO extraction_jobs")) return null;
          if (sql.includes("SELECT * FROM extraction_jobs")) return failed;
          if (sql.includes("UPDATE extraction_jobs")) return queued;
          return null;
        }};
      }};
    },
  };
  const result = await createExtractionJob(db, input);
  assert.equal(result.ok, true);
  assert.equal(result.created, false);
  assert.equal(result.retry, true);
  assert.equal(result.job.id, "job-a");
  assert.equal(result.job.state, "queued");
  assert.match(calls[2].sql, /state = 'queued'.*state = 'failed'/s);
});

test("mesma chave com payload diferente é conflito", async () => {
  const job = {
    id: "job-a", tenant_id: "tenant-a", requested_by_user_id: "user-a",
    state_code: "RJ", city: "Niterói", segment: "Alimentação",
    niche: "Hamburgueria", idempotency_key: "request-123", state: "queued",
  };
  const db = fakeDb([null, job]);
  const result = await createExtractionJob(db, input);
  assert.deepEqual(result, {ok: false, code: "IDEMPOTENCY_CONFLICT"});
});

test("job é reivindicado apenas no tenant indicado", async () => {
  const job = {id: "job-a", tenant_id: "tenant-a", state: "processing"};
  const db = fakeDb([job]);
  const result = await claimExtractionJob(db, "tenant-a", "job-a");
  assert.equal(result.claimed, true);
  assert.match(db.calls[0].sql, /WHERE id = \? AND tenant_id = \? AND state = 'queued'/);
  assert.deepEqual(db.calls[0].values, ["job-a", "tenant-a"]);
});

test("conclusão limita resultado a dez leads", async () => {
  const db = fakeDb([]);
  const result = await completeExtractionJob(db, "tenant-a", "job-a", 11);
  assert.deepEqual(result, {ok: false, code: "INVALID_REQUEST"});
  assert.equal(db.calls.length, 0);
});

test("falha de job é escopada pelo tenant e repetível", async () => {
  const job = {id: "job-a", tenant_id: "tenant-a", state: "failed"};
  const db = fakeDb([null, job]);
  const result = await failExtractionJob(db, "tenant-a", "job-a", "erro");
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.match(db.calls[0].sql, /WHERE id = \? AND tenant_id = \?/);
});
