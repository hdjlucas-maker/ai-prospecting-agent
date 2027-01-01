import { z, isoNow, json, randomId, constantTimeEqual } from './http.js';
import { consumeRateLimit } from './rate-limit.js';
import { buildWhatsAppUrl, normalizeBrazilPhone } from './extraction-jobs.js';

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
    pitch: z.string().max(2000).nullable().optional(),
  })).max(50),
});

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
  if (new TextEncoder().encode(raw).length > 65536) return json({ error: 'payload_too_large' }, 413);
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

  const now = isoNow();
  let stored = 0;
  for (const lead of parsed.data.leads.slice(0, 10)) {
    const phoneE164 = normalizeBrazilPhone(lead.phone);
    if (!phoneE164) continue;
    const pitch = lead.pitch ?? '';
    try {
      const result = await env.DB.prepare(`
        INSERT OR IGNORE INTO leads (
          id, tenant_id, extraction_job_id, business_name, phone, phone_e164,
          address, website_url, instagram_url, menu_url, rating, review_count,
          digital_gap, pitch, whatsapp_url, source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'google_maps', ?, ?)
      `).bind(
        randomId(), job.tenant_id, job.id, lead.businessName, lead.phone, phoneE164,
        lead.address ?? null, lead.websiteUrl ?? null, lead.instagramUrl ?? null,
        lead.menuUrl ?? null, lead.rating ?? null, lead.reviewCount ?? null,
        lead.digitalGap ?? null, pitch, buildWhatsAppUrl(phoneE164, pitch), now, now,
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
