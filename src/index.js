import {
  getAuthContext,
  handleGoogleCallback,
  handleGoogleStart,
  handleLogout,
  handleMe,
} from './auth.js';
import {
  handleBillingStatus,
  handleCheckout,
  handleWebhook,
} from './billing.js';
import { json, sameOrigin } from './http.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'GET' && pathname === '/api/health') {
      try {
        await env.DB.prepare('SELECT 1 AS ok').first();
        return json({ ok: true, database: 'ok' });
      } catch {
        return json({ ok: false, database: 'error' }, 503);
      }
    }

    if (request.method === 'GET' && pathname === '/api/auth/google/start') {
      return handleGoogleStart(request, env);
    }
    if (request.method === 'GET' && pathname === '/api/auth/google/callback') {
      return handleGoogleCallback(request, env);
    }
    if (request.method === 'GET' && pathname === '/api/auth/me') {
      return handleMe(request, env);
    }
    if (request.method === 'POST' && pathname === '/api/auth/logout') {
      if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
      return handleLogout(request, env);
    }

    if (request.method === 'POST' && pathname === '/api/billing/webhook') {
      return handleWebhook(request, env);
    }

    const auth = await getAuthContext(request, env);
    if (!auth) return json({ error: 'unauthorized' }, 401);

    if (request.method === 'POST' && pathname === '/api/billing/checkout') {
      if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
      return handleCheckout(request, env, auth);
    }
    if (request.method === 'GET' && pathname === '/api/billing/status') {
      return handleBillingStatus(env, auth);
    }

    return json({ error: 'not_found' }, 404);
  },
};
