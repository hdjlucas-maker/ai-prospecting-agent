import {
  z,
  addDays,
  constantTimeEqual,
  hmacHex,
  isoNow,
  json,
  randomId,
  randomToken,
  readJsonBody,
} from './http.js';
import { consumeRateLimit } from './rate-limit.js';

export const DEFAULT_INFINITEPAY_HANDLE = 'servicoslucas';

export const PLANS = {
  monthly: {
    code: 'monthly',
    amountCents: 29897,
    days: 30,
    maxInstallments: 1,
    description: 'Delta B2B — Plano Mensal (30 dias · 600 leads)',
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
const verifySchema = z.object({
  orderNsu: z.string().min(1).max(128),
  transactionNsu: z.string().min(1).max(128),
  slug: z.string().min(1).max(128),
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

function resolveHandle(env) {
  const raw = String(env.INFINITEPAY_HANDLE ?? '').replace(/^\$/, '').trim();
  return raw || DEFAULT_INFINITEPAY_HANDLE;
}

async function signWebhookOrder(secret, orderNsu) {
  return hmacHex(secret, `ip-webhook:${orderNsu}`);
}

export async function getAccess(env, tenantId) {
  const sub = await env.DB.prepare(`
    SELECT plan_code, billing_cycle, status, current_period_end, courtesy_until
    FROM subscriptions WHERE tenant_id = ?
  `).bind(tenantId).first();
  if (!sub) return { active: false, plan: null, expiresAt: null, courtesy: false };
  const now = isoNow();
  const paidEnd = sub.status === 'active' && sub.current_period_end > now ? sub.current_period_end : null;
  const courtesyEnd = sub.courtesy_until && sub.courtesy_until > now ? sub.courtesy_until : null;
  const expiresAt = paidEnd && courtesyEnd ? (paidEnd > courtesyEnd ? paidEnd : courtesyEnd) : (paidEnd || courtesyEnd || null);
  return {
    active: Boolean(expiresAt),
    plan: paidEnd ? sub.plan_code : null,
    billingCycle: paidEnd ? sub.billing_cycle : null,
    expiresAt,
    courtesy: Boolean(courtesyEnd) && !paidEnd,
  };
}

export async function handleCheckout(request, env, auth) {
  const handle = resolveHandle(env);
  if (!handle) return json({ error: 'checkout_not_configured' }, 503);
  if (!(await consumeRateLimit(request, env, 'checkout', 15))) {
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

  let webhookUrl = `${baseUrl}/api/billing/webhook`;
  if (!env.INFINITEPAY_WEBHOOK_SECRET && env.AUTH_SECRET) {
    webhookUrl = `${webhookUrl}?sig=${await signWebhookOrder(env.AUTH_SECRET, orderNsu)}`;
  }

  const basePayload = {
    handle,
    order_nsu: orderNsu,
    items: [{ quantity: 1, price: plan.amountCents, description: plan.description }],
    webhook_url: webhookUrl,
    redirect_url: `${baseUrl}/planos?checkout=${encodeURIComponent(orderNsu)}`,
  };

  const linksUrl = env.INFINITEPAY_LINKS_URL || 'https://api.infinitepay.io/invoices/public/checkout/links';
  let providerRes;
  try {
    providerRes = await fetch(linksUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...basePayload, customer: { name: auth.user.name, email: auth.user.email } }),
    });
    if (providerRes.status >= 400 && providerRes.status < 500) {
      providerRes = await fetch(linksUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(basePayload),
      });
    }
  } catch {
    return json({ error: 'checkout_unavailable' }, 502);
  }
  if (!providerRes.ok) return json({ error: 'checkout_failed' }, 502);

  const rawJson = await providerRes.json().catch(() => null);
  const candidate = rawJson?.url || rawJson?.checkout_url || rawJson?.data?.url;
  const parsed = linkResponseSchema.safeParse({ url: candidate });
  if (!parsed.success) return json({ error: 'checkout_invalid_response' }, 502);

  return json({ checkoutUrl: parsed.data.url, orderNsu, plan: plan.code, amountCents: plan.amountCents });
}

export async function handleBillingStatus(env, auth) {
  return json(await getAccess(env, auth.tenant.id));
}

async function verifyAndActivateOrder(env, { handle, orderNsu, transactionNsu, invoiceSlug, paidAmountHint, expectedTenantId = null }) {
  const created = await env.DB.prepare(`
    SELECT tenant_id, payload_json FROM payment_events
    WHERE provider = 'infinitepay' AND provider_event_id = ? AND event_type = 'checkout_created'
    ORDER BY created_at DESC LIMIT 1
  `).bind(orderNsu).first();

  if (!created || (expectedTenantId && created.tenant_id !== expectedTenantId)) {
    return { status: 404, body: { error: 'unknown_order' } };
  }
  let createdPayload;
  try {
    createdPayload = checkoutCreatedSchema.safeParse(JSON.parse(created.payload_json));
  } catch {
    createdPayload = null;
  }
  if (!createdPayload?.success) return { status: 500, body: { error: 'invalid_order' } };

  const plan = PLANS[createdPayload.data.plan];
  const expectedCents = createdPayload.data.amountCents;
  if (paidAmountHint !== undefined && paidAmountHint < expectedCents) {
    return { status: 400, body: { error: 'underpaid' } };
  }

  const checkUrl = env.INFINITEPAY_CHECK_URL || 'https://api.infinitepay.io/invoices/public/checkout/payment_check';
  let checkRes;
  try {
    checkRes = await fetch(checkUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ handle, order_nsu: orderNsu, transaction_nsu: transactionNsu, slug: invoiceSlug }),
    });
  } catch {
    return { status: 502, body: { error: 'confirmation_unavailable' } };
  }
  if (!checkRes.ok) return { status: 502, body: { error: 'confirmation_failed' } };

  const check = paymentCheckSchema.safeParse(await checkRes.json());
  if (!check.success || !check.data.success || !check.data.paid) {
    return { status: 200, body: { ok: true, activated: false } };
  }
  if (check.data.paid_amount !== undefined && check.data.paid_amount < expectedCents) {
    return { status: 400, body: { error: 'underpaid' } };
  }

  const inserted = await env.DB.prepare(`
    INSERT OR IGNORE INTO payment_events (id, provider, provider_event_id, tenant_id, event_type, payload_json, processed_at, created_at)
    VALUES (?, 'infinitepay', ?, ?, 'payment_approved', ?, ?, ?)
  `).bind(randomId(), `approved:${transactionNsu}`, created.tenant_id, JSON.stringify({ order_nsu: orderNsu, transaction_nsu: transactionNsu, confirmed: true }), isoNow(), isoNow()).run();

  if (inserted.changes === 0) {
    return { status: 200, body: { ok: true, activated: false, alreadyActivated: true } };
  }

  const now = isoNow();
  const current = await env.DB.prepare('SELECT status, current_period_end FROM subscriptions WHERE tenant_id = ?').bind(created.tenant_id).first();
  const start = current?.status === 'active' && current.current_period_end > now ? current.current_period_end : now;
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
  `).bind(randomId(), created.tenant_id, transactionNsu, plan.code, plan.code === 'annual' ? 'annual' : 'monthly', start, periodEnd, now, now).run();

  await env.DB.prepare(`
    INSERT INTO audit_logs (id, tenant_id, action, resource_type, resource_id, metadata_json, created_at)
    VALUES (?, ?, 'payment_approved', 'subscription', ?, ?, ?)
  `).bind(randomId(), created.tenant_id, created.tenant_id, JSON.stringify({ plan: plan.code, orderNsu, transactionNsu }), now).run();

  return { status: 200, body: { ok: true, activated: true, plan: plan.code } };
}

export async function handleVerifyPayment(request, env, auth) {
  const handle = resolveHandle(env);
  if (!(await consumeRateLimit(request, env, 'billing-verify', 20))) return json({ error: 'too_many_requests' }, 429);
  const input = await readJsonBody(request, verifySchema);
  if (!input) return json({ error: 'invalid_payload' }, 400);
  const res = await verifyAndActivateOrder(env, {
    handle,
    orderNsu: input.orderNsu,
    transactionNsu: input.transactionNsu,
    invoiceSlug: input.slug,
    expectedTenantId: auth.tenant.id,
  });
  return json(res.body, res.status);
}

export async function handleWebhook(request, env) {
  const handle = resolveHandle(env);
  const sigParam = new URL(request.url).searchParams.get('sig');
  if (!env.INFINITEPAY_WEBHOOK_SECRET && !env.AUTH_SECRET) return json({ error: 'webhook_not_configured' }, 503);
  if (!(await consumeRateLimit(request, env, 'billing-webhook', 60))) return json({ error: 'too_many_requests' }, 429);

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 16384) return json({ error: 'payload_too_large' }, 413);
  let parsedJson = null;
  try { parsedJson = webhookSchema.safeParse(JSON.parse(raw)); } catch {}

  const receivedHeader = request.headers.get('x-delta-webhook-secret') || request.headers.get('x-webhook-secret');
  let authorized = false;
  if (env.INFINITEPAY_WEBHOOK_SECRET && constantTimeEqual(receivedHeader, env.INFINITEPAY_WEBHOOK_SECRET)) {
    authorized = true;
  } else if (sigParam && env.AUTH_SECRET && parsedJson?.success) {
    const expectedSig = await signWebhookOrder(env.AUTH_SECRET, parsedJson.data.order_nsu);
    if (constantTimeEqual(sigParam, expectedSig)) authorized = true;
  }
  if (!authorized) return json({ error: 'unauthorized' }, 401);
  if (!parsedJson?.success) return json({ error: 'invalid_payload' }, 400);

  const b = parsedJson.data;
  const res = await verifyAndActivateOrder(env, {
    handle,
    orderNsu: b.order_nsu,
    transactionNsu: b.transaction_nsu,
    invoiceSlug: b.invoice_slug,
    paidAmountHint: b.paid_amount,
  });
  return json(res.body, res.status);
}
