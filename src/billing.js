import {
  z,
  addDays,
  constantTimeEqual,
  isoNow,
  json,
  randomId,
  randomToken,
  readJsonBody,
} from './http.js';
import { consumeRateLimit } from './rate-limit.js';

export const PLANS = {
  monthly: {
    code: 'monthly',
    amountCents: 29897,
    days: 30,
    maxInstallments: 1,
    description: 'Delta B2B — Plano Mensal (30 dias)',
  },
  annual: {
    code: 'annual',
    amountCents: 49799,
    days: 365,
    maxInstallments: 12,
    description: 'Delta B2B — Plano Anual (365 dias · 24.000 leads)',
  },
  upgrade_annual: {
    code: 'annual',
    amountCents: 44819,
    days: 365,
    maxInstallments: 12,
    description: 'Delta B2B — Upgrade Plano Anual 10% OFF (365 dias · 24.000 leads)',
  },
};

const checkoutSchema = z.object({ plan: z.enum(['monthly', 'annual', 'upgrade_annual']) });
const webhookSchema = z.object({
  order_nsu: z.string().min(1).max(128),
  transaction_nsu: z.string().min(1).max(128),
  invoice_slug: z.string().min(1).max(128),
  paid_amount: z.number().int().nonnegative().optional(),
});
const checkoutCreatedSchema = z.object({
  plan: z.enum(['monthly', 'annual']),
  amountCents: z.number().int().positive(),
});
const linkResponseSchema = z.object({
  url: z.string().url().refine((u) => u.startsWith('https://'), 'checkout url must be https'),
});
const paymentCheckSchema = z.object({
  success: z.boolean(),
  paid: z.boolean(),
  paid_amount: z.number().nonnegative().optional(),
});

export async function getAccess(env, tenantId) {
  const sub = await env.DB.prepare(`
    SELECT plan_code, billing_cycle, status, current_period_end, courtesy_until
    FROM subscriptions WHERE tenant_id = ?
  `).bind(tenantId).first();
  if (!sub) return { active: false, plan: null, expiresAt: null, courtesy: false };

  const now = isoNow();
  const paidEnd = sub.status === 'active' && sub.current_period_end > now ? sub.current_period_end : null;
  const courtesyEnd = sub.courtesy_until && sub.courtesy_until > now ? sub.courtesy_until : null;
  let expiresAt = null;
  if (paidEnd && courtesyEnd) expiresAt = paidEnd > courtesyEnd ? paidEnd : courtesyEnd;
  else expiresAt = paidEnd || courtesyEnd || null;

  return {
    active: Boolean(expiresAt),
    plan: paidEnd ? sub.plan_code : null,
    billingCycle: paidEnd ? sub.billing_cycle : null,
    expiresAt,
    courtesy: Boolean(courtesyEnd) && !paidEnd,
  };
}

export async function handleCheckout(request, env, auth) {
  if (!env.INFINITEPAY_HANDLE) return json({ error: 'checkout_not_configured' }, 503);
  if (!(await consumeRateLimit(request, env, 'checkout', 10))) {
    return json({ error: 'too_many_requests' }, 429);
  }

  const input = await readJsonBody(request, checkoutSchema);
  if (!input) return json({ error: 'invalid_plan' }, 400);

  if (input.plan === 'upgrade_annual') {
    const access = await getAccess(env, auth.tenant.id);
    if (!access.active || access.plan !== 'monthly') {
      return json({ error: 'upgrade_not_eligible' }, 403);
    }
  }

  const plan = PLANS[input.plan];
  const baseUrl = (env.APP_BASE_URL || new URL(request.url).origin).replace(/\/$/, '');
  const orderNsu = `delta-${randomToken(12)}`;
  const now = isoNow();

  await env.DB.prepare(`
    INSERT INTO payment_events (id, provider, provider_event_id, tenant_id, event_type, payload_json, created_at)
    VALUES (?, 'infinitepay', ?, ?, 'checkout_created', ?, ?)
  `).bind(randomId(), orderNsu, auth.tenant.id, JSON.stringify({
    plan: plan.code,
    amountCents: plan.amountCents,
    customerEmail: auth.user.email,
  }), now).run();

  const linksUrl = env.INFINITEPAY_LINKS_URL || 'https://api.infinitepay.io/invoices/public/checkout/links';
  let providerRes;
  try {
    providerRes = await fetch(linksUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        handle: env.INFINITEPAY_HANDLE,
        order_nsu: orderNsu,
        items: [{ quantity: 1, price: plan.amountCents, description: plan.description }],
        customer: { name: auth.user.name, email: auth.user.email },
        webhook_url: `${baseUrl}/api/billing/webhook`,
        redirect_url: `${baseUrl}/planos?checkout=${encodeURIComponent(orderNsu)}`,
      }),
    });
  } catch {
    return json({ error: 'checkout_unavailable' }, 502);
  }
  if (!providerRes.ok) return json({ error: 'checkout_failed' }, 502);

  const parsed = linkResponseSchema.safeParse(await providerRes.json());
  if (!parsed.success) return json({ error: 'checkout_invalid_response' }, 502);

  return json({ checkoutUrl: parsed.data.url, orderNsu, plan: plan.code, amountCents: plan.amountCents });
}

export async function handleBillingStatus(env, auth) {
  return json(await getAccess(env, auth.tenant.id));
}

export async function handleWebhook(request, env) {
  if (!env.INFINITEPAY_WEBHOOK_SECRET) return json({ error: 'webhook_not_configured' }, 503);
  if (!(await consumeRateLimit(request, env, 'billing-webhook', 60))) {
    return json({ error: 'too_many_requests' }, 429);
  }

  const received = request.headers.get('x-delta-webhook-secret') || request.headers.get('x-webhook-secret');
  if (!constantTimeEqual(received, env.INFINITEPAY_WEBHOOK_SECRET)) {
    return json({ error: 'unauthorized' }, 401);
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 16384) return json({ error: 'payload_too_large' }, 413);
  let parsedJson;
  try {
    parsedJson = webhookSchema.safeParse(JSON.parse(raw));
  } catch {
    parsedJson = null;
  }
  if (!parsedJson?.success) return json({ error: 'invalid_payload' }, 400);
  const body = parsedJson.data;

  const created = await env.DB.prepare(`
    SELECT tenant_id, payload_json FROM payment_events
    WHERE provider = 'infinitepay' AND provider_event_id = ? AND event_type = 'checkout_created'
    ORDER BY created_at DESC LIMIT 1
  `).bind(body.order_nsu).first();
  if (!created) return json({ error: 'unknown_order' }, 404);

  let createdPayload;
  try {
    createdPayload = checkoutCreatedSchema.safeParse(JSON.parse(created.payload_json));
  } catch {
    createdPayload = null;
  }
  if (!createdPayload?.success) return json({ error: 'invalid_order' }, 500);
  const plan = PLANS[createdPayload.data.plan];
  const expectedCents = createdPayload.data.amountCents;

  if (body.paid_amount !== undefined && body.paid_amount < expectedCents) {
    return json({ error: 'underpaid' }, 400);
  }

  const checkUrl = env.INFINITEPAY_CHECK_URL || 'https://api.infinitepay.io/invoices/public/checkout/payment_check';
  let checkRes;
  try {
    checkRes = await fetch(checkUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        handle: env.INFINITEPAY_HANDLE,
        order_nsu: body.order_nsu,
        transaction_nsu: body.transaction_nsu,
        slug: body.invoice_slug,
      }),
    });
  } catch {
    return json({ error: 'confirmation_unavailable' }, 502);
  }
  if (!checkRes.ok) return json({ error: 'confirmation_failed' }, 502);

  const check = paymentCheckSchema.safeParse(await checkRes.json());
  if (!check.success || !check.data.success || !check.data.paid) return json({ ok: true, activated: false });
  if (check.data.paid_amount !== undefined && check.data.paid_amount < expectedCents) {
    return json({ error: 'underpaid' }, 400);
  }

  const eventId = `approved:${body.transaction_nsu}`;
  const inserted = await env.DB.prepare(`
    INSERT OR IGNORE INTO payment_events (id, provider, provider_event_id, tenant_id, event_type, payload_json, processed_at, created_at)
    VALUES (?, 'infinitepay', ?, ?, 'payment_approved', ?, ?, ?)
  `).bind(randomId(), eventId, created.tenant_id, JSON.stringify({ ...body, confirmed: true }), isoNow(), isoNow()).run();
  if (inserted.changes === 0) return json({ ok: true, activated: false });

  const now = isoNow();
  const current = await env.DB.prepare('SELECT status, current_period_end, courtesy_until FROM subscriptions WHERE tenant_id = ?')
    .bind(created.tenant_id).first();
  const start = current?.status === 'active' && current.current_period_end > now
    ? current.current_period_end
    : now;
  const periodEnd = addDays(start, plan.days);

  await env.DB.prepare(`
    INSERT INTO subscriptions (
      id, tenant_id, provider, provider_reference, plan_code, billing_cycle, status,
      current_period_start, current_period_end, created_at, updated_at
    ) VALUES (?, ?, 'infinitepay', ?, ?, ?, 'active', ?, ?, ?, ?)
    ON CONFLICT(tenant_id) DO UPDATE SET
      provider_reference = excluded.provider_reference,
      plan_code = excluded.plan_code,
      billing_cycle = excluded.billing_cycle,
      status = 'active',
      current_period_start = excluded.current_period_start,
      current_period_end = excluded.current_period_end,
      cancelled_at = NULL,
      updated_at = excluded.updated_at
  `).bind(
    randomId(),
    created.tenant_id,
    body.transaction_nsu,
    plan.code,
    plan.code === 'annual' ? 'annual' : 'monthly',
    start,
    periodEnd,
    now,
    now,
  ).run();

  await env.DB.prepare(`
    INSERT INTO audit_logs (id, tenant_id, action, resource_type, resource_id, metadata_json, created_at)
    VALUES (?, ?, 'payment_approved', 'subscription', ?, ?, ?)
  `).bind(randomId(), created.tenant_id, created.tenant_id, JSON.stringify({
    plan: plan.code,
    orderNsu: body.order_nsu,
    transactionNsu: body.transaction_nsu,
  }), now).run();

  return json({ ok: true, activated: true });
}
