import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { DEFAULT_INFINITEPAY_HANDLE } from '../src/billing.js';
import { createTestDb } from './helpers/d1.js';
import { createEnv, login, ORIGIN } from './helpers/session.js';

test('usa servicoslucas como handle padrão e ativa plano via /api/billing/verify', async (t) => {
  assert.equal(DEFAULT_INFINITEPAY_HANDLE, 'servicoslucas');
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  delete env.INFINITEPAY_HANDLE;
  delete env.INFINITEPAY_WEBHOOK_SECRET;

  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/checkout/links')) {
      calls.push(JSON.parse(init.body));
      return Response.json({ url: 'https://checkout.infinitepay.io/servicoslucas/p1' });
    }
    if (url.includes('/payment_check')) {
      return Response.json({ success: true, paid: true, paid_amount: 49799 });
    }
    return original(input, init);
  };
  t.after(() => { globalThis.fetch = original; });

  const session = await login(worker, env);
  const chk = await (await worker.fetch(new Request(`${ORIGIN}/api/billing/checkout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify({ plan: 'annual' }),
  }), env)).json();
  assert.equal(calls[0].handle, 'servicoslucas');

  const ver = await (await worker.fetch(new Request(`${ORIGIN}/api/billing/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify({ orderNsu: chk.orderNsu, transactionNsu: 'tx-ok', slug: 'sl-ok' }),
  }), env)).json();
  assert.equal(ver.activated, true);
});
