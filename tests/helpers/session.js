export const ORIGIN = 'https://delta.orderly.tec.br';

export function createEnv(d1, overrides = {}) {
  return {
    DB: d1,
    AUTH_SECRET: 'test-secret-with-at-least-32-characters',
    GOOGLE_CLIENT_ID: 'client-id-teste',
    GOOGLE_CLIENT_SECRET: 'client-secret-teste',
    APP_BASE_URL: ORIGIN,
    INFINITEPAY_HANDLE: 'lojateste',
    INFINITEPAY_WEBHOOK_SECRET: 'segredo-teste',
    INFINITEPAY_LINKS_URL: 'https://api.infinitepay.io/invoices/public/checkout/links',
    INFINITEPAY_CHECK_URL: 'https://api.infinitepay.io/invoices/public/checkout/payment_check',
    N8N_WEBHOOK_URL: 'https://n8n1.orderly.tec.br/webhook/prospect',
    N8N_WEBHOOK_SECRET: 'segredo-n8n-teste',
    N8N_CALLBACK_SECRET: 'segredo-callback-teste',
    ...overrides,
  };
}

export function cookieValue(setCookie, name) {
  const match = setCookie.match(new RegExp(`(?:^|, )${name}=([^;]+)`));
  return match ? match[1] : null;
}

export async function activateAccess(d1, tenantId, days = 30, plan = 'monthly') {
  const now = new Date();
  const end = new Date(now.getTime() + days * 86400000);
  await d1.prepare(`
    INSERT INTO subscriptions (
      id, tenant_id, provider, plan_code, billing_cycle, status,
      current_period_start, current_period_end, created_at, updated_at
    ) VALUES (?, ?, 'infinitepay', ?, ?, 'active', ?, ?, ?, ?)
  `).bind(
    crypto.randomUUID(), tenantId, plan, plan === 'annual' ? 'annual' : 'monthly',
    now.toISOString(), end.toISOString(), now.toISOString(), now.toISOString(),
  ).run();
  return end.toISOString();
}

export async function login(worker, env, sub = 'sub-1', email = 'assinante@example.com') {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/token')) return Response.json({ access_token: 'token-google' });
    if (url.includes('/userinfo')) {
      return Response.json({ sub, email, email_verified: true, name: email.split('@')[0] });
    }
    return original(input);
  };
  try {
    const start = await worker.fetch(new Request(`${ORIGIN}/api/auth/google/start`), env);
    const state = cookieValue(start.headers.get('set-cookie'), 'delta_oauth_state');
    const callback = await worker.fetch(
      new Request(`${ORIGIN}/api/auth/google/callback?code=ok&state=${state}`, {
        headers: { cookie: `delta_oauth_state=${state}` },
      }),
      env,
    );
    return cookieValue(callback.headers.get('set-cookie'), 'delta_session');
  } finally {
    globalThis.fetch = original;
  }
}
