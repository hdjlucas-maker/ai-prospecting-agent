import {
  z,
  addDays,
  constantTimeEqual,
  getCookie,
  hmacHex,
  isoNow,
  json,
  randomId,
  randomToken,
  redirect,
  setCookie,
  sha256Hex,
} from './http.js';
import { consumeRateLimit } from './rate-limit.js';
import { getAccess } from './billing.js';
import { isMaster } from './master.js';

export const SESSION_COOKIE = 'delta_session';
export const OAUTH_COOKIE = 'delta_oauth_state';
const STATE_TTL_SECONDS = 600;
const SESSION_DAYS = 30;

const callbackQuerySchema = z.object({
  code: z.string().min(1).max(2048),
  state: z.string().min(1).max(512),
});

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
});

const googleProfileSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  email_verified: z.literal(true),
  name: z.string().min(1).optional(),
});

function oauthConfig(env) {
  if (!env.AUTH_SECRET || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return {
    secret: env.AUTH_SECRET,
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    baseUrl: env.APP_BASE_URL || 'https://delta.orderly.tec.br',
    tokenUrl: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
    userinfoUrl: env.GOOGLE_USERINFO_URL || 'https://www.googleapis.com/oauth2/v3/userinfo',
  };
}

async function createOAuthState(secret) {
  const state = randomToken(16);
  const verifier = randomToken(32);
  const expiresAt = Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS;
  const payload = `${state}.${verifier}.${expiresAt}`;
  const signature = await hmacHex(secret, payload);
  return { token: `${payload}.${signature}`, state, verifier };
}

async function verifyOAuthState(secret, token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [state, verifier, expRaw, signature] = parts;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const expected = await hmacHex(secret, `${state}.${verifier}.${expRaw}`);
  if (!constantTimeEqual(signature, expected)) return null;
  return { state, verifier };
}

async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function getAuthContext(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(`
    SELECT s.id AS session_id, s.user_id, s.active_tenant_id, s.expires_at,
           u.email, u.name, u.google_sub, t.name AS tenant_name, t.slug AS tenant_slug
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    LEFT JOIN tenants t ON t.id = s.active_tenant_id
    WHERE s.token_hash = ?
  `).bind(tokenHash).first();

  if (!row || row.expires_at <= isoNow() || !row.active_tenant_id) return null;
  return {
    sessionId: row.session_id,
    user: { id: row.user_id, email: row.email, name: row.name, google_sub: row.google_sub },
    tenant: { id: row.active_tenant_id, name: row.tenant_name, slug: row.tenant_slug },
  };
}

export async function handleGoogleStart(request, env) {
  const config = oauthConfig(env);
  if (!config) return json({ error: 'oauth_not_configured' }, 503);

  const allowed = await consumeRateLimit(request, env, 'oauth-start', 20);
  if (!allowed) return json({ error: 'too_many_requests' }, 429);

  const oauth = await createOAuthState(config.secret);
  const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorization.searchParams.set('client_id', config.clientId);
  authorization.searchParams.set('redirect_uri', `${config.baseUrl}/api/auth/google/callback`);
  authorization.searchParams.set('response_type', 'code');
  authorization.searchParams.set('scope', 'openid email profile');
  authorization.searchParams.set('state', oauth.token);
  authorization.searchParams.set('code_challenge', await pkceChallenge(oauth.verifier));
  authorization.searchParams.set('code_challenge_method', 'S256');
  authorization.searchParams.set('prompt', 'select_account');

  return redirect(authorization.toString(), {
    'Set-Cookie': setCookie(OAUTH_COOKIE, oauth.token, { maxAge: STATE_TTL_SECONDS }),
  });
}

async function upsertAccount(env, profile) {
  const existing = await env.DB.prepare('SELECT id, email, name, google_sub FROM users WHERE google_sub = ?')
    .bind(profile.sub).first();

  if (existing) {
    const membership = await env.DB.prepare(`
      SELECT t.id, t.name, t.slug
      FROM tenant_users tu
      JOIN tenants t ON t.id = tu.tenant_id
      WHERE tu.user_id = ? AND tu.role = 'owner'
      ORDER BY tu.created_at ASC LIMIT 1
    `).bind(existing.id).first();
    if (!membership) throw new Error('account_without_tenant');
    return { user: existing, tenant: membership };
  }

  const byEmail = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(profile.email).first();
  if (byEmail) throw new Error('email_already_bound');

  const userId = randomId();
  const tenantId = randomId();
  const name = profile.name || profile.email.split('@')[0];
  const local = profile.email.split('@')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'conta';
  const slug = `${local}-${userId.slice(0, 8)}`;
  const now = isoNow();

  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, email, name, google_sub, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(userId, profile.email.toLowerCase(), name, profile.sub, now, now, now),
    env.DB.prepare('INSERT INTO tenants (id, name, slug, owner_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(tenantId, name, slug, userId, now, now),
    env.DB.prepare("INSERT INTO tenant_users (tenant_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)")
      .bind(tenantId, userId, now),
  ]);

  return {
    user: { id: userId, email: profile.email.toLowerCase(), name, google_sub: profile.sub },
    tenant: { id: tenantId, name, slug },
  };
}

export async function handleGoogleCallback(request, env) {
  const config = oauthConfig(env);
  if (!config) return json({ error: 'oauth_not_configured' }, 503);

  const allowed = await consumeRateLimit(request, env, 'oauth-callback', 20);
  if (!allowed) return json({ error: 'too_many_requests' }, 429);

  const url = new URL(request.url);
  const query = callbackQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success) return json({ error: 'invalid_callback' }, 400);

  const cookieToken = getCookie(request, OAUTH_COOKIE);
  if (!cookieToken || !constantTimeEqual(query.data.state, cookieToken)) {
    return json({ error: 'invalid_state' }, 400);
  }
  const state = await verifyOAuthState(config.secret, cookieToken);
  if (!state) return json({ error: 'expired_state' }, 400);

  const tokenBody = new URLSearchParams({
    code: query.data.code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: `${config.baseUrl}/api/auth/google/callback`,
    grant_type: 'authorization_code',
    code_verifier: state.verifier,
  });
  const tokenRes = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: tokenBody.toString(),
  });
  if (!tokenRes.ok) return json({ error: 'oauth_exchange_failed' }, 502);
  const tokens = tokenResponseSchema.safeParse(await tokenRes.json());
  if (!tokens.success) return json({ error: 'oauth_exchange_failed' }, 502);

  const profileRes = await fetch(config.userinfoUrl, {
    headers: { Authorization: `Bearer ${tokens.data.access_token}`, accept: 'application/json' },
  });
  if (!profileRes.ok) return json({ error: 'oauth_profile_failed' }, 502);
  const profile = googleProfileSchema.safeParse(await profileRes.json());
  if (!profile.success) return json({ error: 'email_not_verified' }, 403);

  let account;
  try {
    account = await upsertAccount(env, profile.data);
  } catch (err) {
    if (err.message === 'email_already_bound' || err.message === 'account_without_tenant') {
      return json({ error: 'account_conflict' }, 403);
    }
    throw err;
  }

  const sessionToken = randomToken(32);
  const tokenHash = await sha256Hex(sessionToken);
  const expiresAt = addDays(isoNow(), SESSION_DAYS);
  await env.DB.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, active_tenant_id, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(randomId(), account.user.id, tokenHash, account.tenant.id, expiresAt, isoNow()).run();

  return redirect(`${config.baseUrl}/`, [
    ['Set-Cookie', setCookie(SESSION_COOKIE, sessionToken, { maxAge: SESSION_DAYS * 86400 })],
    ['Set-Cookie', setCookie(OAUTH_COOKIE, '', { maxAge: 0 })],
  ]);
}

export async function handleMe(request, env) {
  const auth = await getAuthContext(request, env);
  if (!auth) return json({ error: 'unauthorized' }, 401);
  return json({
    user: { id: auth.user.id, email: auth.user.email, name: auth.user.name },
    tenant: auth.tenant,
    isMaster: isMaster(env, auth),
    access: await getAccess(env, auth.tenant.id),
  });
}

export async function handleLogout(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  return json({ ok: true }, 200, {
    'Set-Cookie': setCookie(SESSION_COOKIE, '', { maxAge: 0 }),
  });
}
