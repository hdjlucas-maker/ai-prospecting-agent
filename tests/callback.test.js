import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { createTestDb } from './helpers/d1.js';
import { activateAccess, createEnv, login, ORIGIN } from './helpers/session.js';

const SEARCH = { estado: 'RJ', cidade: 'Duque de Caxias', segmento: 'Alimentação', nicho: 'Hamburgueria' };
const CALLBACK_HEADERS = { 'content-type': 'application/json', 'x-delta-callback-secret': 'segredo-callback-teste' };

function leadPayload(i, phone = `(21) 99999-${String(1000 + i).slice(-4)}`, pitch = 'Oi, vi que sua empresa não tem site') {
  return {
    businessName: `Empresa ${i}`,
    phone,
    address: 'Rua A, 123',
    websiteUrl: '',
    pitch,
  };
}

async function sendCallback(env, body, headers = CALLBACK_HEADERS) {
  return worker.fetch(new Request(`${ORIGIN}/api/internal/n8n/callback`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  }), env);
}

test('callback exige segredo válido e job existente no D1', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const noSecret = await sendCallback(env, { jobId: 'job-x', leads: [] }, { 'content-type': 'application/json' });
  assert.equal(noSecret.status, 401);

  const wrongSecret = await sendCallback(env, { jobId: 'job-x', leads: [] }, {
    'content-type': 'application/json',
    'x-delta-callback-secret': 'errado',
  });
  assert.equal(wrongSecret.status, 401);

  const unknown = await sendCallback(env, { jobId: 'job-inexistente', leads: [] });
  assert.equal(unknown.status, 404);
});

test('callback grava até 10 leads, normaliza telefone e monta link de WhatsApp seguro', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/webhook/prospect')) return Response.json({ ok: true });
    return original(input);
  };
  t.after(() => { globalThis.fetch = original; });

  const session = await login(worker, env);
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  await activateAccess(d1, me.tenant.id);

  const created = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', origin: ORIGIN,
      cookie: `delta_session=${session}`, 'idempotency-key': 'chave-callback',
    },
    body: JSON.stringify(SEARCH),
  }), env)).json();

  const payload = {
    jobId: created.jobId,
    leads: Array.from({ length: 12 }, (_, i) => leadPayload(i)),
  };
  const res = await sendCallback(env, payload);
  assert.equal(res.status, 200);

  const status = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect/${created.jobId}`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(status.job.state, 'completed');
  assert.equal(status.job.resultCount, 10);
  assert.equal(status.leads.length, 10);
  assert.equal(status.quota.leadsUsed, 10);
  assert.equal(status.leads[0].phone_e164, '5521999991000');
  assert.equal(status.leads[0].whatsapp_url, 'https://wa.me/5521999991000?text=Oi%2C%20vi%20que%20sua%20empresa%20n%C3%A3o%20tem%20site');

  const repeat = await sendCallback(env, payload);
  assert.equal(repeat.status, 200);
  const after = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect/${created.jobId}`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(after.leads.length, 10);
  assert.equal(after.quota.leadsUsed, 10);
});

test('leads do callback ficam restritos à conta do job', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/webhook/prospect')) return Response.json({ ok: true });
    return original(input);
  };
  t.after(() => { globalThis.fetch = original; });

  const sessionA = await login(worker, env, 'sub-a', 'a@example.com');
  const sessionB = await login(worker, env, 'sub-b', 'b@example.com');
  const meA = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${sessionA}` } }), env)).json();
  await activateAccess(d1, meA.tenant.id);

  const created = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', origin: ORIGIN,
      cookie: `delta_session=${sessionA}`, 'idempotency-key': 'chave-isolamento',
    },
    body: JSON.stringify(SEARCH),
  }), env)).json();

  await sendCallback(env, { jobId: created.jobId, leads: [leadPayload(1)] });

  const statusB = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect/${created.jobId}`, {
    headers: { cookie: `delta_session=${sessionB}` },
  }), env)).json();
  assert.equal(statusB.error, 'not_found');
  const leadsB = await d1.prepare('SELECT COUNT(*) AS total FROM leads WHERE tenant_id = ?').bind('não-existe').first();
  assert.equal(leadsB.total, 0);
});
