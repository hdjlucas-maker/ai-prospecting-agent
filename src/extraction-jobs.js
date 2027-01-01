import { isoNow, randomId } from './http.js';

export function normalizeBrazilPhone(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) return digits;
  if (!digits.startsWith('55') && (digits.length === 10 || digits.length === 11)) return `55${digits}`;
  return null;
}

export function buildWhatsAppUrl(phoneE164, pitch) {
  return `https://wa.me/${phoneE164}?text=${encodeURIComponent(String(pitch ?? '').trim())}`;
}

export async function createOrReuseJob(env, tenantId, userId, input, idempotencyKey) {
  const existing = await env.DB.prepare(`
    SELECT * FROM extraction_jobs WHERE tenant_id = ? AND idempotency_key = ?
  `).bind(tenantId, idempotencyKey).first();

  if (existing) {
    if (
      existing.state_code !== input.estado ||
      existing.city !== input.cidade ||
      existing.segment !== input.segmento ||
      existing.niche !== input.nicho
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
        idempotency_key, created_at
      ) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?)
    `).bind(
      jobId, tenantId, userId, input.estado, input.cidade, input.segmento, input.nicho,
      idempotencyKey, isoNow(),
    ).run();
  } catch (err) {
    if (String(err.message).includes('cycle extraction limit exceeded') || String(err.message).includes('daily extraction limit exceeded')) return { quotaExceeded: true };
    if (String(err.message).includes('UNIQUE constraint failed')) {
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

export async function dispatchToN8n(env, job) {
  if (!env.N8N_WEBHOOK_URL || !env.N8N_WEBHOOK_SECRET) {
    throw new Error('n8n_not_configured');
  }
  const res = await fetch(env.N8N_WEBHOOK_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-delta-webhook-secret': env.N8N_WEBHOOK_SECRET,
    },
    body: JSON.stringify({
      jobId: job.id,
      estado: job.state_code,
      cidade: job.city,
      segmento: job.segment,
      nicho: job.niche,
    }),
  });
  if (!res.ok) throw new Error(`n8n_http_${res.status}`);
}

export async function getJobStatus(env, tenantId, jobId) {
  const job = await env.DB.prepare('SELECT * FROM extraction_jobs WHERE id = ? AND tenant_id = ?')
    .bind(jobId, tenantId).first();
  if (!job) return null;

  const leads = await env.DB.prepare(`
    SELECT id, business_name, phone, phone_e164, address, website_url, instagram_url,
           pitch, whatsapp_url, pipeline_stage, estimated_value_cents, notes, created_at
    FROM leads WHERE tenant_id = ? AND extraction_job_id = ? ORDER BY created_at ASC
  `).bind(tenantId, jobId).all();

  const sub = await env.DB.prepare(`
    SELECT plan_code, status, current_period_start, current_period_end, courtesy_until
    FROM subscriptions WHERE tenant_id = ?
  `).bind(tenantId).first();
  const now = isoNow();
  const isAnnual = sub?.status === 'active' && sub.current_period_end > now && sub.plan_code === 'annual';
  const isMonthly = sub?.status === 'active' && sub.current_period_end > now && sub.plan_code !== 'annual';
  const cycleStart = isAnnual || isMonthly
    ? (sub.current_period_start || new Date(Date.parse(sub.current_period_end) - (isAnnual ? 365 : 30) * 86400000).toISOString())
    : (sub?.courtesy_until > now ? new Date(Date.parse(sub.courtesy_until) - 7 * 86400000).toISOString() : now);

  const cycleJobs = await env.DB.prepare(`
    SELECT COUNT(*) AS cnt FROM extraction_jobs
    WHERE tenant_id = ? AND state != 'failed' AND created_at >= ?
  `).bind(tenantId, cycleStart).first();
  const cycleLeads = await env.DB.prepare(`
    SELECT COUNT(*) AS cnt FROM leads
    WHERE tenant_id = ? AND created_at >= ?
  `).bind(tenantId, cycleStart).first();

  const jobsLimit = isAnnual ? 2400 : (isMonthly ? 60 : 15);
  const leadsLimit = isAnnual ? 24000 : (isMonthly ? 600 : 150);

  return {
    job: {
      id: job.id,
      state: job.state,
      estado: job.state_code,
      cidade: job.city,
      segmento: job.segment,
      nicho: job.niche,
      resultCount: job.result_count,
      errorMessage: job.error_message,
      createdAt: job.created_at,
      finishedAt: job.finished_at,
    },
    leads: leads.results,
    quota: {
      plan: isAnnual ? 'annual' : (isMonthly ? 'monthly' : 'courtesy'),
      jobsUsed: cycleJobs?.cnt ?? 0,
      leadsUsed: cycleLeads?.cnt ?? 0,
      jobsLimit,
      leadsLimit,
    },
  };
}
