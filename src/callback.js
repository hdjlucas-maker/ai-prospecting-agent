import { z, isoNow, json, randomId, constantTimeEqual } from './http.js';
import { consumeRateLimit } from './rate-limit.js';
import { buildWhatsAppUrl, getCycleQuota, normalizeBrazilPhone } from './extraction-jobs.js';
import {
  calculateLeadScore,
  detectSiteType,
  digitalGapLabel,
  normalizeLeadLinks,
} from './lead-intel.js';

const callbackSchema = z.object({
  jobId: z.string().min(1).max(64),
  leads: z.array(z.object({
    businessName: z.string().trim().min(1).max(200),
    phone: z.string().max(40),
    address: z.string().max(300).nullable().optional(),
    websiteUrl: z.string().max(500).nullable().optional(),
    instagramUrl: z.string().max(500).nullable().optional(),
    menuUrl: z.string().max(500).nullable().optional(),
    rating: z.coerce.number().min(0).max(5).nullable().optional(),
    reviewCount: z.coerce.number().int().nonnegative().nullable().optional(),
    digitalGap: z.string().max(200).nullable().optional(),
    siteType: z.string().max(40).nullable().optional(),
    pitch: z.string().max(2000).nullable().optional(),
  })).max(100),
});

async function isTenantMaster(env, tenantId) {
  const owner = await env.DB.prepare(`
    SELECT LOWER(u.email) AS email FROM tenant_users tu
    JOIN users u ON u.id = tu.user_id
    WHERE tu.tenant_id = ? AND tu.role = 'owner' LIMIT 1
  `).bind(tenantId).first();
  if (!owner?.email) return false;
  const masterList = [
    'hdjlucas@gmail.com',
    ...String(env.MASTER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  ];
  return masterList.includes(owner.email);
}

export async function handleN8nCallback(request, env) {
  if (!env.N8N_CALLBACK_SECRET) return json({ error: 'callback_not_configured' }, 503);
  const received = request.headers.get('x-delta-callback-secret');
  if (!constantTimeEqual(received, env.N8N_CALLBACK_SECRET)) {
    return json({ error: 'unauthorized' }, 401);
  }
  if (!(await consumeRateLimit(request, env, 'n8n-callback', 60))) {
    return json({ error: 'too_many_requests' }, 429);
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 131072) return json({ error: 'payload_too_large' }, 413);
  let parsed;
  try {
    parsed = callbackSchema.safeParse(JSON.parse(raw));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) return json({ error: 'invalid_payload' }, 400);
  const job = await env.DB.prepare('SELECT * FROM extraction_jobs WHERE id = ?')
    .bind(parsed.data.jobId).first();
  if (!job) return json({ error: 'unknown_job' }, 404);
  if (job.state === 'completed') return json({ ok: true, alreadyCompleted: true });

  const requestedCap = Math.min(Math.max(Number(job.requested_leads) || 10, 1), 100);
  const master = await isTenantMaster(env, job.tenant_id);
  const quota = await getCycleQuota(env, job.tenant_id, master);
  const availableInCycle = Math.max(0, quota.leadsLimit - quota.leadsUsed);
  const maxToStore = master ? requestedCap : Math.min(requestedCap, availableInCycle);

  const now = isoNow();
  let stored = 0;
  for (const lead of parsed.data.leads) {
    if (stored >= maxToStore) break;
    const phoneE164 = normalizeBrazilPhone(lead.phone);
    if (!phoneE164) continue;
    const links = normalizeLeadLinks(lead);
    const siteType = detectSiteType(links);
    const score = calculateLeadScore({
      siteType,
      rating: lead.rating ?? null,
      reviewCount: lead.reviewCount ?? null,
      phoneE164,
      address: lead.address ?? null,
    });
    const gap = lead.digitalGap || digitalGapLabel(siteType);
    const pitch = lead.pitch ?? '';
    try {
      const result = await env.DB.prepare(`
        INSERT OR IGNORE INTO leads (
          id, tenant_id, extraction_job_id, business_name, phone, phone_e164,
          city, state_code, segment, niche, address, website_url, instagram_url,
          menu_url, rating, review_count, digital_gap, site_type, score, pitch,
          whatsapp_url, source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'google_maps', ?, ?)
      `).bind(
        randomId(), job.tenant_id, job.id, lead.businessName, lead.phone, phoneE164,
        job.city ?? null, job.state_code ?? null, job.segment ?? null, job.niche ?? null,
        lead.address ?? null, links.websiteUrl, links.instagramUrl,
        links.menuUrl, lead.rating ?? null, lead.reviewCount ?? null,
        gap, siteType, score, pitch, buildWhatsAppUrl(phoneE164, pitch), now, now,
      ).run();
      stored += result.changes ?? 0;
    } catch (err) {
      if (String(err.message).includes('daily lead limit exceeded')) break;
      throw err;
    }
  }
  await env.DB.prepare(`
    UPDATE extraction_jobs
    SET state = 'completed', result_count = ?, error_message = NULL, finished_at = ?
    WHERE id = ? AND tenant_id = ?
  `).bind(stored, now, job.id, job.tenant_id).run();
  return json({ ok: true, stored });
}
