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
    GOOGLE_TOKEN_URL: 'https://oauth2.googleapis.com/token',
    GOOGLE_USERINFO_URL: 'https://www.googleapis.com/oauth2/v3/userinfo',
  };
}

function stubGoogleFetch(t, user = {}) {
  const original = globalThis.fetch;
  const profile = {
    sub: 'google-sub-1',
    email: 'assinante@example.com',
    email_verified: true,
    name: 'Assinante Teste',
    ...user,
  };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/token')) {
      return Response.json({ access_token: 'google-access-token', token_type: 'Bearer' });
    }
    if (url.includes('/userinfo')) {
      assert.equal(new Request(url, init).headers.get('Authorization'), 'Bearer google-access-token');
      return Response.json(profile);
    }
    return original(input, init);
  };
  t.after(() => {
    globalThis.fetch = original;
  });
}

function cookieValue(setCookie, name) {
  const match = setCookie.match(new RegExp(`(?:^|, )${name}=([^;]+)`));
  return match ? match[1] : null;
}

test('sem sessão, /api/auth/me retorna 401', async () => {
  const { d1 } = createTestDb();
  const res = await worker.fetch(new Request(`${ORIGIN}/api/auth/me`), createEnv(d1));
  assert.equal(res.status, 401);
});

test('login Google cria usuário, conta privada e sessão utilizável', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  stubGoogleFetch(t);

  const start = await worker.fetch(new Request(`${ORIGIN}/api/auth/google/start`), env);
  assert.equal(start.status, 302);
  const location = new URL(start.headers.get('location'));
  assert.equal(location.origin, 'https://accounts.google.com');
  const oauthCookie = start.headers.get('set-cookie');
  assert.match(oauthCookie, /^delta_oauth_state=[^;]+;/);
  assert.ok(oauthCookie.includes('HttpOnly'));
  assert.ok(oauthCookie.includes('Secure'));
  assert.ok(oauthCookie.includes('SameSite=Lax'));

  const stateFromCookie = cookieValue(oauthCookie, 'delta_oauth_state');
  assert.equal(location.searchParams.get('state'), stateFromCookie);

  const callback = await worker.fetch(
    new Request(`${ORIGIN}/api/auth/google/callback?code=codigo-valido&state=${stateFromCookie}`, {
      headers: { cookie: `delta_oauth_state=${stateFromCookie}` },
    }),
    env,
  );
  assert.equal(callback.status, 302);
  const sessionCookie = callback.headers.get('set-cookie');
  assert.match(sessionCookie, /^delta_session=[^;]+;/);
  assert.ok(sessionCookie.includes('HttpOnly'));
  assert.ok(sessionCookie.includes('Secure'));
  const sessionToken = cookieValue(sessionCookie, 'delta_session');

  const me = await worker.fetch(
    new Request(`${ORIGIN}/api/auth/me`, { headers: { cookie: `delta_session=${sessionToken}` } }),
    env,
  );
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.user.email, 'assinante@example.com');
  assert.ok(body.tenant.id);
  assert.equal(body.user.name, 'Assinante Teste');
});
