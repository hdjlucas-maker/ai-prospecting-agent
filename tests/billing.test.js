import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { createTestDb } from './helpers/d1.js';
import { createEnv, login, ORIGIN } from './helpers/session.js';

function stubInfinitePay(t, { paid = true, paidAmount = 29897, succeeded = true } = {}) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/checkout/links')) {
      const body = JSON.parse(init.body);
      calls.push({ type: 'links', body });
      return Response.json({ url: 'https://checkout.infinitepay.io/abc123' });
    }
    if (url.includes('/payment_check')) {
      const body = JSON.parse(init.body);
      calls.push({ type: 'check', body });
      return Response.json({ success: succeeded, paid, paid_amount: paidAmount });
    }
    return original(input, init);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

test('conta nova não tem acesso ativo até pagamento confirmado', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const session = await login(worker, env);
  const me = await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env);
  const body = await me.json();
  assert.equal(body.access.active, false);
});

test('checkout mensal cria link na InfinitePay com valor e handle do servidor', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const calls = stubInfinitePay(t);
  const session = await login(worker, env);

  const res = await worker.fetch(new Request(`${ORIGIN}/api/billing/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify({ plan: 'monthly' }),
  }), env);

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.checkoutUrl, 'https://checkout.infinitepay.io/abc123');
  assert.ok(body.orderNsu);
  const link = calls.find((c) => c.type === 'links');
  assert.equal(link.body.handle, 'lojateste');
  assert.equal(link.body.items[0].price, 29897);
  assert.equal(link.body.order_nsu, body.orderNsu);
  assert.equal(link.body.webhook_url, `${ORIGIN}/api/billing/webhook`);
});

test('webhook forjado ou pagamento não confirmado não libera acesso', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  stubInfinitePay(t, { paid: false, succeeded: true });
  const session = await login(worker, env);

  const checkout = await (await worker.fetch(new Request(`${ORIGIN}/api/billing/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify({ plan: 'monthly' }),
  }), env)).json();

  const forged = await worker.fetch(new Request(`${ORIGIN}/api/billing/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-delta-webhook-secret': 'segredo-teste' },
    body: JSON.stringify({ order_nsu: 'nao-existe', transaction_nsu: 'tx-forged', invoice_slug: 'slug-forged' }),
  }), env);
  assert.equal(forged.status, 404);

  const unpaid = await worker.fetch(new Request(`${ORIGIN}/api/billing/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-delta-webhook-secret': 'segredo-teste' },
    body: JSON.stringify({ order_nsu: checkout.orderNsu, transaction_nsu: 'tx-unpaid', invoice_slug: 'slug-unpaid' }),
  }), env);
  assert.equal(unpaid.status, 200);

  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  assert.equal(me.access.active, false);
});

test('pagamento confirmado ativa plano mensal por 30 dias e é idempotente', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  stubInfinitePay(t, { paid: true, paidAmount: 29897 });
  const session = await login(worker, env);

  const checkout = await (await worker.fetch(new Request(`${ORIGIN}/api/billing/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify({ plan: 'monthly' }),
  }), env)).json();

  const webhookBody = {
    order_nsu: checkout.orderNsu,
    transaction_nsu: 'tx-aprovada',
    invoice_slug: 'slug-aprovada',
    capture_method: 'pix',
    paid_amount: 29897,
  };
  const webhookHeaders = { 'content-type': 'application/json', 'x-delta-webhook-secret': 'segredo-teste' };
  const approved = await worker.fetch(new Request(`${ORIGIN}/api/billing/webhook`, {
    method: 'POST', headers: webhookHeaders, body: JSON.stringify(webhookBody),
  }), env);
  assert.equal(approved.status, 200);

  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  assert.equal(me.access.active, true);
  assert.equal(me.access.plan, 'monthly');
  const firstEnd = me.access.expiresAt;

  const repeat = await worker.fetch(new Request(`${ORIGIN}/api/billing/webhook`, {
    method: 'POST', headers: webhookHeaders, body: JSON.stringify(webhookBody),
  }), env);
  assert.equal(repeat.status, 200);

  const me2 = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }), env)).json();
  assert.equal(me2.access.expiresAt, firstEnd);
  const events = await d1.prepare("SELECT COUNT(*) AS total FROM payment_events WHERE event_type = 'payment_approved'").first();
  assert.equal(events.total, 1);
});

test('webhook sem segredo configurado é rejeitado e valor abaixo do plano não ativa', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  stubInfinitePay(t, { paid: true, paidAmount: 100 });
  const session = await login(worker, env);

  const checkout = await (await worker.fetch(new Request(`${ORIGIN}/api/billing/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify({ plan: 'annual' }),
  }), env)).json();

  const noSecret = await worker.fetch(new Request(`${ORIGIN}/api/billing/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ order_nsu: checkout.orderNsu, transaction_nsu: 'tx-1', invoice_slug: 'slug-1' }),
  }), env);
  assert.equal(noSecret.status, 401);

  const underpaid = await worker.fetch(new Request(`${ORIGIN}/api/billing/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-delta-webhook-secret': 'segredo-teste' },
    body: JSON.stringify({ order_nsu: checkout.orderNsu, transaction_nsu: 'tx-2', invoice_slug: 'slug-2', paid_amount: 100 }),
  }), env);
  assert.equal(underpaid.status, 400);
});
