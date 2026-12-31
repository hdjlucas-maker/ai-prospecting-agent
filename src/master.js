import { z, addDays, isoNow, json, randomId, readJsonBody } from './http.js';
import { getAccess } from './billing.js';

const DEFAULT_MASTER_EMAIL = 'hdjlucas@gmail.com';
const COURTESY_DAYS = 7;

const tenantSchema = z.object({ tenantId: z.string().min(1).max(64) });
const accessSchema = z.object({
  tenantId: z.string().min(1).max(64),
  action: z.enum(['activate', 'extend', 'revoke']),
  plan: z.enum(['monthly', 'annual']).optional(),
  days: z.number().int().min(1).max(365).optional(),
});

export function isMaster(env, auth) {
  const expected = (env.MASTER_EMAIL || DEFAULT_MASTER_EMAIL).toLowerCase();
  return Boolean(auth?.user?.google_sub) && auth.user.email.toLowerCase() === expected;
}

async function futureEnd(row) {
  const now = isoNow();
  const candidates = [now];
  if (row?.current_period_end && row.current_period_end > now) candidates.push(row.current_period_end);
  if (row?.courtesy_until && row.courtesy_until > now) candidates.push(row.courtesy_until);
  return candidates.sort().at(-1);
}

export async function handleMasterUsers(env) {
  const rows = await env.DB.prepare(`
    SELECT u.id AS user_id, u.email, u.name, u.created_at AS user_created_at,
           t.id AS tenant_id, t.name AS tenant_name,
           s.plan_code, s.billing_cycle, s.status, s.current_period_end, s.courtesy_until
    FROM users u
    LEFT JOIN tenant_users tu ON tu.user_id = u.id AND tu.role = 'owner'
    LEFT JOIN tenants t ON t.id = tu.tenant_id
    LEFT JOIN subscriptions s ON s.tenant_id = t.id
    ORDER BY u.created_at DESC LIMIT 500
  `).all();

  const users = [];
  let active = 0;
  let expired = 0;
  for (const row of rows.results) {
    const access = row.tenant_id ? await getAccess(env, row.tenant_id) : { active: false, expiresAt: null };
    if (access.active) active += 1;
    else expired += 1;
    users.push({
      userId: row.user_id,
      email: row.email,
      name: row.name,
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
      plan: row.plan_code,
      billingCycle: row.billing_cycle,
      status: row.status,
      accessState: access.active ? (access.courtesy ? 'courtesy' : 'active') : (row.status ? 'expired' : 'never'),
      expiresAt: access.expiresAt,
      courtesyUntil: row.courtesy_until,
      createdAt: row.user_created_at,
    });
  }

  return json({ users, summary: { total: users.length, active, expired } });
}

export async function handleMasterCourtesy(request, env, auth) {
  const input = await readJsonBody(request, tenantSchema);
  if (!input) return json({ error: 'invalid_payload' }, 400);

  const tenant = await env.DB.prepare('SELECT id FROM tenants WHERE id = ?').bind(input.tenantId).first();
  if (!tenant) return json({ error: 'tenant_not_found' }, 404);

  const sub = await env.DB.prepare(`
    SELECT status, plan_code, billing_cycle, current_period_end, courtesy_until
    FROM subscriptions WHERE tenant_id = ?
  `).bind(input.tenantId).first();

  const now = isoNow();
  const previousPeriodEnd = await futureEnd(sub);
  const newPeriodEnd = addDays(previousPeriodEnd, COURTESY_DAYS);

  if (sub) {
    await env.DB.prepare('UPDATE subscriptions SET courtesy_until = ?, updated_at = ? WHERE tenant_id = ?')
      .bind(newPeriodEnd, now, input.tenantId).run();
  } else {
    await env.DB.prepare(`
      INSERT INTO subscriptions (
        id, tenant_id, provider, plan_code, billing_cycle, status, courtesy_until, created_at, updated_at
      ) VALUES (?, ?, 'infinitepay', 'none', 'monthly', 'pending', ?, ?, ?)
    `).bind(randomId(), input.tenantId, newPeriodEnd, now, now).run();
  }

  await env.DB.prepare(`
    INSERT INTO courtesy_grants (
      id, tenant_id, granted_by_user_id, days, previous_period_end, new_period_end, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(randomId(), input.tenantId, auth.user.id, COURTESY_DAYS, previousPeriodEnd, newPeriodEnd, now).run();

  await env.DB.prepare(`
    INSERT INTO audit_logs (id, tenant_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at)
    VALUES (?, ?, ?, 'master_courtesy_granted', 'subscription', ?, ?, ?)
  `).bind(randomId(), input.tenantId, auth.user.id, input.tenantId, JSON.stringify({
    days: COURTESY_DAYS,
    previousPeriodEnd,
    newPeriodEnd,
  }), now).run();

  return json({ ok: true, tenantId: input.tenantId, days: COURTESY_DAYS, previousPeriodEnd, newPeriodEnd });
}

export async function handleMasterAccess(request, env, auth) {
  const input = await readJsonBody(request, accessSchema);
  if (!input) return json({ error: 'invalid_payload' }, 400);

  const tenant = await env.DB.prepare('SELECT id FROM tenants WHERE id = ?').bind(input.tenantId).first();
  if (!tenant) return json({ error: 'tenant_not_found' }, 404);

  const now = isoNow();
  const sub = await env.DB.prepare('SELECT plan_code, billing_cycle, status, current_period_end, courtesy_until FROM subscriptions WHERE tenant_id = ?')
    .bind(input.tenantId).first();

  if (input.action === 'revoke') {
    await env.DB.prepare(`
      INSERT INTO subscriptions (
        id, tenant_id, provider, plan_code, billing_cycle, status, cancelled_at, created_at, updated_at
      ) VALUES (?, ?, 'infinitepay', ?, ?, 'cancelled', ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        status = 'cancelled', cancelled_at = excluded.cancelled_at,
        courtesy_until = NULL, updated_at = excluded.updated_at
    `).bind(randomId(), input.tenantId, sub?.plan_code ?? 'none', sub?.billing_cycle ?? 'monthly', now, now, now).run();
  } else {
    const plan = input.plan ?? (sub?.plan_code === 'annual' ? 'annual' : 'monthly');
    const days = input.days ?? (plan === 'annual' ? 365 : 30);
    const start = await futureEnd(sub);
    const end = addDays(start, days);
    await env.DB.prepare(`
      INSERT INTO subscriptions (
        id, tenant_id, provider, plan_code, billing_cycle, status,
        current_period_start, current_period_end, created_at, updated_at
      ) VALUES (?, ?, 'infinitepay', ?, ?, 'active', ?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        plan_code = excluded.plan_code,
        billing_cycle = excluded.billing_cycle,
        status = 'active',
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        cancelled_at = NULL,
        updated_at = excluded.updated_at
    `).bind(randomId(), input.tenantId, plan, plan === 'annual' ? 'annual' : 'monthly', start, end, now, now).run();
  }

  await env.DB.prepare(`
    INSERT INTO audit_logs (id, tenant_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at)
    VALUES (?, ?, ?, ?, 'subscription', ?, ?, ?)
  `).bind(randomId(), input.tenantId, auth.user.id,
    input.action === 'revoke' ? 'master_access_revoked' : 'master_access_granted',
    input.tenantId, JSON.stringify({ action: input.action, plan: input.plan, days: input.days }), now).run();

  return json({ ok: true, tenantId: input.tenantId, action: input.action });
}
