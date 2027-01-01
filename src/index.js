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
  handleVerifyPayment,
  handleWebhook,
} from './billing.js';
import { handleProspect, handleProspectStatus, handleQuota } from './prospect.js';
import { handleN8nCallback } from './callback.js';
import { handleListLeads, handleUpdateLead } from './crm.js';
import { handleMasterAccess, handleMasterCourtesy, handleMasterUsers, isMaster } from './master.js';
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
    if (request.method === 'GET' && pathname === '/api/auth/google/start') return handleGoogleStart(request, env);
    if (request.method === 'GET' && pathname === '/api/auth/google/callback') return handleGoogleCallback(request, env);
    if (request.method === 'GET' && pathname === '/api/auth/me') return handleMe(request, env);
    if (request.method === 'POST' && pathname === '/api/auth/logout') {
      if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
      return handleLogout(request, env);
    }
    if (request.method === 'POST' && pathname === '/api/billing/webhook') return handleWebhook(request, env);
    if (request.method === 'POST' && pathname === '/api/internal/n8n/callback') return handleN8nCallback(request, env);

    const auth = await getAuthContext(request, env);
    if (!auth) return json({ error: 'unauthorized' }, 401);

    if (pathname.startsWith('/api/master/')) {
      if (!isMaster(env, auth)) return json({ error: 'forbidden' }, 403);
      if (request.method === 'GET' && pathname === '/api/master/users') return handleMasterUsers(env);
      if (request.method === 'POST' && pathname === '/api/master/courtesy') {
        if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
        return handleMasterCourtesy(request, env, auth);
      }
      if (request.method === 'POST' && pathname === '/api/master/access') {
        if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
        return handleMasterAccess(request, env, auth);
      }
      return json({ error: 'not_found' }, 404);
    }
    if (request.method === 'POST' && pathname === '/api/billing/checkout') {
      if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
      return handleCheckout(request, env, auth);
    }
    if (request.method === 'POST' && pathname === '/api/billing/verify') {
      if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
      return handleVerifyPayment(request, env, auth);
    }
    if (request.method === 'GET' && pathname === '/api/billing/status') return handleBillingStatus(env, auth);
    if (request.method === 'GET' && pathname === '/api/quota') return handleQuota(env, auth);
    if (request.method === 'POST' && pathname === '/api/prospect') {
      if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
      return handleProspect(request, env, auth);
    }
    const statusMatch = pathname.match(/^\/api\/prospect\/([A-Za-z0-9_-]{1,64})$/);
    if (request.method === 'GET' && statusMatch) return handleProspectStatus(request, env, auth, statusMatch[1]);
    if (request.method === 'GET' && pathname === '/api/leads') return handleListLeads(request, env, auth);
    const leadMatch = pathname.match(/^\/api\/leads\/([A-Za-z0-9_-]{1,64})$/);
    if (request.method === 'PATCH' && leadMatch) {
      if (!sameOrigin(request)) return json({ error: 'invalid_origin' }, 403);
      return handleUpdateLead(request, env, auth, leadMatch[1]);
    }
    return json({ error: 'not_found' }, 404);
  },
};
