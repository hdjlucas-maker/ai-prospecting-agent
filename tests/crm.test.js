import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { createTestDb } from './helpers/d1.js';
import { createEnv, login, ORIGIN } from './helpers/session.js';

const STAGES = ['Novo', 'Contatado', 'Em conversa', 'Qualificado', 'Fechado', 'Desqualificado'];

async function seedLead(d1, tenantId, id, name, phone, stage = 'Novo') {
  await d1.prepare(`
    INSERT INTO leads (id, tenant_id, business_name, phone, phone_e164, pipeline_stage, pitch, whatsapp_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(id, tenantId, name, phone, '55' + phone.replace(/\D/g, ''), stage, 'Mensagem de teste', 'https://wa.me/5521999990001?text=Oi').run();
}

async function patchLead(session, id, body, env) {
  return worker.fetch(new Request(`${ORIGIN}/api/leads/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify(body),
  }), env);
}

test('listagem de leads é privada por conta e aceita filtro e busca', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const sessionA = await login(worker, env, 'sub-a', 'a@example.com');
  const sessionB = await login(worker, env, 'sub-b', 'b@example.com');
  const meA = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${sessionA}` } }), env)).json();
  const meB = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${sessionB}` } }), env)).json();

  await seedLead(d1, meA.tenant.id, 'l-a1', 'Padaria Aurora', '21999990001', 'Novo');
  await seedLead(d1, meA.tenant.id, 'l-a2', 'Clínica Vida', '21999990002', 'Qualificado');
  await seedLead(d1, meB.tenant.id, 'l-b1', 'Oficina B', '21999990003', 'Novo');

  const allA = await (await worker.fetch(new Request(`${ORIGIN}/api/leads`, {
    headers: { cookie: `delta_session=${sessionA}` },
  }), env)).json();
  assert.equal(allA.leads.length, 2);
  assert.ok(allA.leads.every((l) => /Aurora|Vida/.test(l.business_name)));

  const filtered = await (await worker.fetch(new Request(`${ORIGIN}/api/leads?stage=Qualificado&q=Vida`, {
    headers: { cookie: `delta_session=${sessionA}` },
  }), env)).json();
  assert.equal(filtered.leads.length, 1);
  assert.equal(filtered.leads[0].id, 'l-a2');

  assert.deepEqual(STAGES, ['Novo', 'Contatado', 'Em conversa', 'Qualificado', 'Fechado', 'Desqualificado']);
});

test('lead pode mudar de etapa, receber notas e valor estimado', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const session = await login(worker, env);
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  await seedLead(d1, me.tenant.id, 'l-1', 'Padaria Aurora', '21999990001');

  const res = await patchLead(session, 'l-1', {
    pipelineStage: 'Em conversa',
    notes: 'Retornar na sexta',
    estimatedValueCents: 29897,
  }, env);
  assert.equal(res.status, 200);

  const leads = await (await worker.fetch(new Request(`${ORIGIN}/api/leads`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(leads.leads[0].pipeline_stage, 'Em conversa');
  assert.equal(leads.leads[0].notes, 'Retornar na sexta');
  assert.equal(leads.leads[0].estimated_value_cents, 29897);
});

test('etapa inválida e valor negativo são rejeitados no servidor', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const session = await login(worker, env);
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  await seedLead(d1, me.tenant.id, 'l-1', 'Padaria Aurora', '21999990001');

  assert.equal((await patchLead(session, 'l-1', { pipelineStage: 'new' }, env)).status, 400);
  assert.equal((await patchLead(session, 'l-1', { estimatedValueCents: -1 }, env)).status, 400);
  assert.equal((await patchLead(session, 'l-1', {}, env)).status, 400);
});

test('conta não pode alterar lead de outra conta', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const sessionA = await login(worker, env, 'sub-a', 'a@example.com');
  const sessionB = await login(worker, env, 'sub-b', 'b@example.com');
  const meA = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${sessionA}` } }), env)).json();
  await seedLead(d1, meA.tenant.id, 'l-a1', 'Padaria Aurora', '21999990001', 'Novo');

  const res = await patchLead(sessionB, 'l-a1', { pipelineStage: 'Fechado' }, env);
  assert.equal(res.status, 404);

  const original = await d1.prepare('SELECT pipeline_stage FROM leads WHERE id = ?').bind('l-a1').first();
  assert.equal(original.pipeline_stage, 'Novo');
});
