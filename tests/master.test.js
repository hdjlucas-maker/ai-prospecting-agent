import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { createTestDb } from './helpers/d1.js';
import { activateAccess, createEnv, login, ORIGIN } from './helpers/session.js';

async function masterRequest(session, path, body, env) {
  return worker.fetch(new Request(`${ORIGIN}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
}

test('painel master é bloqueado no servidor para qualquer conta que não seja o administrador', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const session = await login(worker, env, 'sub-comum', 'cliente@example.com');

  assert.equal((await masterRequest(session, '/api/master/users', null, env)).status, 403);
  assert.equal((await masterRequest(session, '/api/master/courtesy', { tenantId: 't1' }, env)).status, 403);
  assert.equal((await masterRequest(session, '/api/master/access', { tenantId: 't1', action: 'revoke' }, env)).status, 403);
  const grants = await d1.prepare('SELECT COUNT(*) AS total FROM courtesy_grants').first();
  assert.equal(grants.total, 0);
});

test('administrador vê usuários, plano, status e vencimento', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const master = await login(worker, env, 'sub-master', 'hdjlucas@gmail.com');
  const client = await login(worker, env, 'sub-cliente', 'cliente@example.com');
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${client}` } }), env)).json();
  await activateAccess(d1, me.tenant.id, 30, 'annual');

  const res = await masterRequest(master, '/api/master/users', null, env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.users.length, 2);
  const row = data.users.find((u) => u.email === 'cliente@example.com');
  assert.equal(row.plan, 'annual');
  assert.equal(row.accessState, 'active');
  assert.ok(row.expiresAt);
  assert.equal(data.summary.total, 2);
});

test('cortesia de 7 dias libera conta expirada sem falsificar pagamento', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const master = await login(worker, env, 'sub-master', 'hdjlucas@gmail.com');
  const client = await login(worker, env, 'sub-cliente', 'cliente@example.com');
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${client}` } }), env)).json();

  const before = await masterRequest(master, '/api/master/courtesy', { tenantId: me.tenant.id }, env);
  assert.equal(before.status, 200);
  const granted = await before.json();
  assert.equal(granted.days, 7);
  assert.ok(granted.newPeriodEnd > granted.previousPeriodEnd);

  const access = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${client}` } }), env)).json();
  assert.equal(access.access.active, true);
  assert.equal(access.access.courtesy, true);
  assert.equal(access.access.plan, null);
  assert.equal(access.access.expiresAt, granted.newPeriodEnd);

  const grants = await d1.prepare('SELECT COUNT(*) AS total FROM courtesy_grants WHERE tenant_id = ?').bind(me.tenant.id).first();
  assert.equal(grants.total, 1);
  const payments = await d1.prepare("SELECT COUNT(*) AS total FROM payment_events WHERE event_type = 'payment_approved'").first();
  assert.equal(payments.total, 0);
});

test('cortesia soma 7 dias ao vencimento vigente e não encurta assinatura paga', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const master = await login(worker, env, 'sub-master', 'hdjlucas@gmail.com');
  const client = await login(worker, env, 'sub-cliente', 'cliente@example.com');
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${client}` } }), env)).json();
  const paidEnd = await activateAccess(d1, me.tenant.id, 30, 'monthly');

  const res = await masterRequest(master, '/api/master/courtesy', { tenantId: me.tenant.id }, env);
  assert.equal(res.status, 200);
  const granted = await res.json();
  assert.equal(granted.previousPeriodEnd, paidEnd);

  const paid = await d1.prepare('SELECT current_period_end, courtesy_until FROM subscriptions WHERE tenant_id = ?').bind(me.tenant.id).first();
  assert.equal(paid.current_period_end, paidEnd);
  const expected = new Date(new Date(paidEnd).getTime() + 7 * 86400000).toISOString();
  assert.equal(paid.courtesy_until, expected);
});

test('administrador pode ativar, estender e revogar acesso com auditoria', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const master = await login(worker, env, 'sub-master', 'hdjlucas@gmail.com');
  const client = await login(worker, env, 'sub-cliente', 'cliente@example.com');
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${client}` } }), env)).json();

  const activated = await masterRequest(master, '/api/master/access', {
    tenantId: me.tenant.id, action: 'activate', plan: 'annual', days: 365,
  }, env);
  assert.equal(activated.status, 200);
  assert.equal((await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${client}` } }), env)).json()).access.plan, 'annual');

  const revoked = await masterRequest(master, '/api/master/access', {
    tenantId: me.tenant.id, action: 'revoke',
  }, env);
  assert.equal(revoked.status, 200);
  assert.equal((await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${client}` } }), env)).json()).access.active, false);

  const logs = await d1.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE action IN ('master_access_granted','master_access_revoked')").first();
  assert.equal(logs.total, 2);
});
