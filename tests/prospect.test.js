import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { createTestDb } from './helpers/d1.js';
import { activateAccess, createEnv, login, ORIGIN } from './helpers/session.js';

const SEARCH = { estado: 'RJ', cidade: 'Duque de Caxias', segmento: 'Alimentação', nicho: 'Hamburgueria' };

function stubN8n(t) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/webhook/prospect')) {
      calls.push({ headers: new Headers(init.headers), body: JSON.parse(init.body) });
      return Response.json({ ok: true });
    }
    return original(input, init);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

async function prospect(session, body = SEARCH, key = 'chave-01', env) {
  return worker.fetch(new Request(`${ORIGIN}/api/prospect`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      cookie: `delta_session=${session}`,
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  }), env);
}

test('sem assinatura ativa ou cortesia, a busca é bloqueada no servidor', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  stubN8n(t);
  const session = await login(worker, env);

  const res = await prospect(session, SEARCH, 'chave-01', env);
  assert.equal(res.status, 403);
  const jobs = await d1.prepare('SELECT COUNT(*) AS total FROM extraction_jobs').first();
  assert.equal(jobs.total, 0);
});

test('busca ativa cria job, envia ao n8n com segredo e respeita cota e idempotência', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const calls = stubN8n(t);
  const session = await login(worker, env);
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  await activateAccess(d1, me.tenant.id);

  const res = await prospect(session, SEARCH, 'chave-01', env);
  assert.equal(res.status, 202);
  const created = await res.json();
  assert.ok(created.jobId);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get('x-delta-webhook-secret'), 'segredo-n8n-teste');
  assert.equal(calls[0].body.jobId, created.jobId);
  assert.equal(calls[0].body.nicho, 'Hamburgueria');

  const status = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect/${created.jobId}`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(status.job.state, 'processing');
  assert.equal(status.quota.jobsUsed, 1);

  const secondSearch = await prospect(session, SEARCH, 'chave-02', env);
  assert.equal(secondSearch.status, 202, 'plano mensal permite múltiplas buscas no mesmo dia dentro do ciclo de 60 buscas');

  const retry = await prospect(session, SEARCH, 'chave-01', env);
  assert.equal(retry.status, 202);
  const retried = await retry.json();
  assert.equal(retried.jobId, created.jobId);
  assert.equal(calls.length, 2, 'job já em processamento não deve ser reenviado');

  const jobs = await d1.prepare('SELECT COUNT(*) AS total FROM extraction_jobs').first();
  assert.equal(jobs.total, 2);
});

test('falha no envio ao n8n permite retry com a mesma chave sem consumir cota extra', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const original = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/webhook/prospect')) {
      attempts += 1;
      if (attempts === 1) return new Response(null, { status: 500 });
      return Response.json({ ok: true });
    }
    return original(input, init);
  };
  t.after(() => { globalThis.fetch = original; });

  const session = await login(worker, env);
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  await activateAccess(d1, me.tenant.id);

  const failed = await prospect(session, SEARCH, 'chave-falha', env);
  assert.equal(failed.status, 502);
  const status = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect/${(await failed.json()).jobId}`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(status.job.state, 'failed');
  assert.equal(status.quota.jobsUsed, 0);

  const retry = await prospect(session, SEARCH, 'chave-falha', env);
  assert.equal(retry.status, 202);
  assert.equal(attempts, 2);
  const jobs = await d1.prepare('SELECT COUNT(*) AS total FROM extraction_jobs').first();
  assert.equal(jobs.total, 1);
});

test('mesma chave com parâmetros diferentes retorna conflito', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  stubN8n(t);
  const session = await login(worker, env);
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  await activateAccess(d1, me.tenant.id);

  await prospect(session, SEARCH, 'chave-01', env);
  const conflict = await prospect(session, { ...SEARCH, nicho: 'Pizzaria' }, 'chave-01', env);
  assert.equal(conflict.status, 409);
});

test('status de job de outra conta não vaza dados', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  stubN8n(t);
  const sessionA = await login(worker, env, 'sub-a', 'a@example.com');
  const sessionB = await login(worker, env, 'sub-b', 'b@example.com');
  const meA = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${sessionA}` } }), env)).json();
  await activateAccess(d1, meA.tenant.id);

  const created = await (await prospect(sessionA, SEARCH, 'chave-a1', env)).json();
  const other = await worker.fetch(new Request(`${ORIGIN}/api/prospect/${created.jobId}`, {
    headers: { cookie: `delta_session=${sessionB}` },
  }), env);
  assert.equal(other.status, 404);
});
