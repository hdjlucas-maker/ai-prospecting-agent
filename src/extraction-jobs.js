import { isoNow, randomId } from './http.js';

export const MAX_LEADS_PER_SEARCH = 50;

export function normalizeBrazilPhone(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) return digits;
  if (!digits.startsWith('55') && (digits.length === 10 || digits.length === 11)) return `55${digits}`;
  return null;
}

export function buildWhatsAppUrl(phoneE164, pitch) {
  return `https://wa.me/${phoneE164}?text=${encodeURIComponent(String(pitch ?? '').trim())}`;
}

export async function getCycleQuota(env, tenantId, master = false) {
  const sub = await env.DB.prepare(`
    SELECT plan_code, billing_cycle, status, current_period_start, current_period_end, courtesy_until
    FROM subscriptions WHERE tenant_id = ?
  `).bind(tenantId).first();
  const now = isoNow();
  const isAnnual = sub?.status === 'active' && sub.current_period_end > now && sub.plan_code === 'annual';
  const isMonthly = sub?.status === 'active' && sub.current_period_end > now && sub.plan_code !== 'annual';
  const hasCourtesy = Boolean(sub?.courtesy_until && sub.courtesy_until > now);
  const windowDays = isAnnual ? 365 : 30;
  const cycleStart = isAnnual || isMonthly
    ? (sub.current_period_start && sub.current_period_start <= now
        ? sub.current_period_start
        : new Date(Date.parse(now) - windowDays * 86400000).toISOString())
    : (hasCourtesy ? new Date(Date.parse(sub.courtesy_until) - 7 * 86400000).toISOString() : now);

  const cycleJobs = await env.DB.prepare(`
    SELECT COUNT(*) AS cnt FROM extraction_jobs
    WHERE tenant_id = ? AND state != 'failed' AND created_at >= ?
  `).bind(tenantId, cycleStart).first();
  const cycleLeads = await env.DB.prepare(`
    SELECT COUNT(*) AS cnt FROM leads
    WHERE tenant_id = ? AND created_at >= ?
  `).bind(tenantId, cycleStart).first();
  const inFlight = await env.DB.prepare(`
    SELECT COALESCE(SUM(COALESCE(requested_leads, 10)), 0) AS cnt FROM extraction_jobs
    WHERE tenant_id = ? AND state IN ('queued', 'processing') AND created_at >= ?
  `).bind(tenantId, cycleStart).first();

  const jobsLimit = master ? 100000 : (isAnnual ? 2400 : (isMonthly ? 60 : 15));
  const leadsLimit = master ? 1000000 : (isAnnual ? 24000 : (isMonthly ? 600 : 150));
  const active = Boolean(isAnnual || isMonthly || hasCourtesy || master);
  const jobsUsed = cycleJobs?.cnt ?? 0;
  const leadsUsed = cycleLeads?.cnt ?? 0;
  const leadsReserved = inFlight?.cnt ?? 0;
  const leadsRemaining = active ? Math.max(0, leadsLimit - leadsUsed - leadsReserved) : 0;

  return {
    plan: master ? 'master' : (isAnnual ? 'annual' : (isMonthly ? 'monthly' : 'courtesy')),
    jobsUsed,
    leadsUsed,
    leadsReserved,
    jobsLimit,
    leadsLimit,
    leadsRemaining,
    maxPerSearch: Math.min(MAX_LEADS_PER_SEARCH, leadsRemaining),
  };
}

export async function createOrReuseJob(env, tenantId, userId, input, idempotencyKey) {
  const requestedLeads = input.quantidade ?? 10;
  const existing = await env.DB.prepare(`
    SELECT * FROM extraction_jobs WHERE tenant_id = ? AND idempotency_key = ?
  `).bind(tenantId, idempotencyKey).first();
  if (existing) {
    const existingQty = existing.requested_leads ?? 10;
    if (
      existing.state_code !== input.estado ||
      existing.city !== input.cidade ||
      existing.segment !== input.segmento ||
      existing.niche !== input.nicho ||
      existingQty !== requestedLeads
    ) {
      return { conflict: true };
    }
    return { job: existing, reused: true };
  }
  const jobId = randomId();
  try {
    await env.DB.prepare(`
      INSERT INTO extraction_jobs (
        id, tenant_id, requested_by_user_id, state, state_code, city, segment, niche,
        idempotency_key, requested_leads, created_at
      ) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      jobId, tenantId, userId, input.estado, input.cidade, input.segmento, input.nicho,
      idempotencyKey, requestedLeads, isoNow(),
    ).run();
  } catch (err) {
    const msg = String(err.message);
    if (
      msg.includes('cycle extraction limit exceeded') ||
      msg.includes('cycle leads limit exceeded') ||
      msg.includes('daily extraction limit exceeded')
    ) {
      return { quotaExceeded: true };
    }
    if (msg.includes('UNIQUE constraint failed')) {
      const raced = await env.DB.prepare(`
        SELECT * FROM extraction_jobs WHERE tenant_id = ? AND idempotency_key = ?
      `).bind(tenantId, idempotencyKey).first();
      if (raced) return { job: raced, reused: true };
    }
    throw err;
  }
  return {
    job: {
      id: jobId,
      tenant_id: tenantId,
      state: 'queued',
      state_code: input.estado,
      city: input.cidade,
      segment: input.segmento,
      niche: input.nicho,
      requested_leads: requestedLeads,
    },
  };
}

export async function claimJob(env, jobId, tenantId) {
  const row = await env.DB.prepare(`
    UPDATE extraction_jobs SET state = 'processing', started_at = ?
    WHERE id = ? AND tenant_id = ? AND state IN ('queued', 'failed')
    RETURNING *
  `).bind(isoNow(), jobId, tenantId).first();
  return row ?? null;
}

export async function dispatchToN8n(env, job, extra = {}) {
  if (!env.N8N_WEBHOOK_URL || !env.N8N_WEBHOOK_SECRET) {
    throw new Error('n8n_not_configured');
  }
  const payload = {
    jobId: job.id,
    estado: job.state_code,
    cidade: job.city,
    segmento: job.segment,
    nicho: job.niche,
    quantidade: job.requested_leads ?? 10,
  };
  if (extra.oferta) payload.oferta = extra.oferta;
  const res = await fetch(env.N8N_WEBHOOK_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-delta-webhook-secret': env.N8N_WEBHOOK_SECRET,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`n8n_http_${res.status}`);
}

export async function getJobStatus(env, tenantId, jobId, master = false) {
  const job = await env.DB.prepare('SELECT * FROM extraction_jobs WHERE id = ? AND tenant_id = ?')
    .bind(jobId, tenantId).first();
  if (!job) return null;
  const leads = await env.DB.prepare(`
    SELECT id, business_name, phone, phone_e164, city, state_code, segment, niche,
           address, website_url, instagram_url, menu_url, rating, review_count,
           digital_gap, site_type, score, pitch, whatsapp_url, pipeline_stage,
           estimated_value_cents, notes, created_at
    FROM leads WHERE tenant_id = ? AND extraction_job_id = ?
    ORDER BY score DESC, created_at ASC, rowid ASC
  `).bind(tenantId, jobId).all();
  const quota = await getCycleQuota(env, tenantId, master);
  return {
    job: {
      id: job.id,
      state: job.state,
      estado: job.state_code,
      cidade: job.city,
      segmento: job.segment,
      nicho: job.nicho,
      requestedLeads: job.requested_leads ?? 10,
      resultCount: job.result_count,
      errorMessage: job.error_message,
      createdAt: job.created_at,
      finishedAt: job.finished_at,
    },
    leads: leads.results,
    quota,
  };
}
