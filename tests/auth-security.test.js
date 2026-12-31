import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { createTestDb } from './helpers/d1.js';

const ORIGIN = 'https://delta.orderly.tec.br';

function createEnv(d1) {
  return {
    DB: d1,
    AUTH_SECRET: 'test-secret-with-at-least-32-characters',
    GOOGLE_CLIENT_ID: 'client-id-teste',
    GOOGLE_CLIENT_SECRET: 'client-secret-teste',
    APP_BASE_URL: ORIGIN,
  };
}

function cookieValue(setCookie, name) {
  const match = setCookie.match(new RegExp(`(?:^|, )${name}=([^;]+)`));
  return match ? match[1] : null;
}

async function login(env, sub, email) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/token')) return Response.json({ access_token: 'token' });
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

test('rotas privadas exigem sessão antes de qualquer consulta', async () => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  for (const [method, path] of [
    ['GET', '/api/prospect/job-1'],
    ['POST', '/api/prospect'],
    ['GET', '/api/leads'],
    ['GET', '/api/master/users'],
  ]) {
    const res = await worker.fetch(new Request(`${ORIGIN}${path}`, { method }), env);
    assert.equal(res.status, 401, `${method} ${path} deveria exigir sessão`);
  }
});

test('logout invalida a sessão no D1 e limpa o cookie', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const session = await login(env, 'sub-logout', 'logout@example.com');

  const out = await worker.fetch(
    new Request(`${ORIGIN}/api/auth/logout`, {
      method: 'POST',
      headers: { cookie: `delta_session=${session}`, origin: ORIGIN },
    }),
    env,
  );
  assert.equal(out.status, 200);
  assert.ok(out.headers.get('set-cookie').includes('delta_session=;'));

  const me = await worker.fetch(
    new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${session}` } }),
    env,
  );
  assert.equal(me.status, 401);
});

test('callback rejeita state forjado ou sem cookie', async () => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const res = await worker.fetch(new Request(`${ORIGIN}/api/auth/google/callback?code=ok&state=forjado`), env);
  assert.equal(res.status, 400);
});

test('duas contas Google recebem tenants distintos e não compartilham dados', async () => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const a = await login(env, 'sub-a', 'a@example.com');
  const b = await login(env, 'sub-b', 'b@example.com');
  assert.notEqual(a, b);

  const meA = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${a}` } }), env)).json();
  const meB = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${b}` } }), env)).json();
  assert.notEqual(meA.tenant.id, meB.tenant.id);

  const sessions = await d1.prepare('SELECT COUNT(*) AS total FROM sessions').first();
  assert.equal(sessions.total, 2);
});

test('login sofre rate limit após muitas tentativas', async () => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  let last = 200;
  for (let i = 0; i < 22; i += 1) {
    last = (await worker.fetch(new Request(`${ORIGIN}/api/auth/google/start`), env)).status;
  }
  assert.equal(last, 429);
});
