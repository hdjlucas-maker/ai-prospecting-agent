import { z, json, readJsonBody } from './http.js';
import { getAccess } from './billing.js';
import { isMaster } from './master.js';
import { consumeRateLimit } from './rate-limit.js';
import {
  MAX_LEADS_PER_SEARCH,
  claimJob,
  createOrReuseJob,
  dispatchToN8n,
  getCycleQuota,
  getJobStatus,
} from './extraction-jobs.js';

const searchSchema = z.object({
  estado: z.string().regex(/^[A-Z]{2}$/),
  cidade: z.string().trim().min(2).max(80),
  segmento: z.string().trim().min(2).max(60),
  nicho: z.string().trim().min(2).max(80),
  quantidade: z.coerce.number().int().min(1).max(MAX_LEADS_PER_SEARCH).default(10),
  oferta: z.string().trim().max(160).optional(),
});

export async function handleQuota(env, auth) {
  const master = isMaster(env, auth);
  const access = await getAccess(env, auth.tenant.id);
  const quota = await getCycleQuota(env, auth.tenant.id, master);
  return json({ access, quota });
}

export async function handleProspect(request, env, auth) {
  const master = isMaster(env, auth);
  const access = await getAccess(env, auth.tenant.id);
  if (!access.active && !master) return json({ error: 'subscription_required' }, 403);
  if (!(await consumeRateLimit(request, env, 'prospect', 30))) {
    return json({ error: 'too_many_requests' }, 429);
  }
  const input = await readJsonBody(request, searchSchema);
  if (!input) return json({ error: 'invalid_search' }, 400);
  const key = request.headers.get('idempotency-key');
  if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) {
    return json({ error: 'invalid_idempotency_key' }, 400);
  }
  const result = await createOrReuseJob(env, auth.tenant.id, auth.user.id, input, key);
  if (result.conflict) return json({ error: 'idempotency_conflict' }, 409);
  if (result.quotaExceeded) {
    const quota = await getCycleQuota(env, auth.tenant.id, master);
    const canUpgrade = access.plan === 'monthly';
    return json({
      error: 'cycle_quota_exceeded',
      canUpgrade,
      upgradePlan: canUpgrade ? 'upgrade_annual' : null,
      upgradeAmountCents: canUpgrade ? 44819 : null,
      discountPercent: canUpgrade ? 10 : null,
      quota,
    }, 429);
  }
  const { job, reused } = result;
  if (reused && (job.state === 'processing' || job.state === 'completed')) {
    return json({ jobId: job.id, state: job.state, reused: true }, 202);
  }
  const claimed = await claimJob(env, job.id, auth.tenant.id);
  if (!claimed) return json({ jobId: job.id, state: job.state, reused: true }, 202);
  try {
    await dispatchToN8n(env, claimed, { oferta: input.oferta });
  } catch (err) {
    await env.DB.prepare("UPDATE extraction_jobs SET state = 'failed', error_message = ?, finished_at = ? WHERE id = ? AND tenant_id = ?")
      .bind(String(err.message).slice(0, 200), new Date().toISOString(), job.id, auth.tenant.id).run();
    return json({ error: 'dispatch_failed', jobId: job.id }, 502);
  }
  return json({ jobId: job.id, state: 'processing', reused: Boolean(reused) }, 202);
}

export async function handleProspectStatus(request, env, auth, jobId) {
  const status = await getJobStatus(env, auth.tenant.id, jobId, isMaster(env, auth));
  if (!status) return json({ error: 'not_found' }, 404);
  return json(status);
}
