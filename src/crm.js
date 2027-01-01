import { z, isoNow, json, randomId, readJsonBody } from './http.js';
import { SITE_TYPES } from './lead-intel.js';

export const PIPELINE_STAGES = [
  'Novo',
  'Contatado',
  'Em conversa',
  'Qualificado',
  'Fechado',
  'Desqualificado',
];

const stageSchema = z.enum(PIPELINE_STAGES);

const listQuerySchema = z.object({
  stage: stageSchema.optional(),
  q: z.string().trim().max(100).optional(),
  siteType: z.enum(SITE_TYPES).optional(),
  sort: z.enum(['recent', 'score', 'value']).optional(),
});

const patchSchema = z.object({
  pipelineStage: stageSchema.optional(),
  notes: z.string().max(2000).nullable().optional(),
  estimatedValueCents: z.number().int().min(0).max(100000000).optional(),
  nextFollowupAt: z.string().max(40).nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, 'at least one field is required');

const LEAD_COLUMNS = [
  'id', 'tenant_id', 'business_name', 'phone', 'phone_e164',
  'city', 'state_code', 'segment', 'niche', 'address',
  'website_url', 'instagram_url', 'menu_url', 'rating', 'review_count',
  'digital_gap', 'site_type', 'score', 'pitch', 'whatsapp_url',
  'notes', 'pipeline_stage', 'estimated_value_cents', 'next_followup_at',
  'created_at', 'updated_at',
];

export async function handleListLeads(request, env, auth) {
  const url = new URL(request.url);
  const parsed = listQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return json({ error: 'invalid_filter' }, 400);
  const conditions = ['tenant_id = ?'];
  const params = [auth.tenant.id];
  if (parsed.data.stage) {
    conditions.push('pipeline_stage = ?');
    params.push(parsed.data.stage);
  }
  if (parsed.data.siteType) {
    conditions.push('site_type = ?');
    params.push(parsed.data.siteType);
  }
  if (parsed.data.q) {
    conditions.push(`(
      instr(lower(business_name), lower(?)) > 0
      OR instr(lower(COALESCE(notes, '')), lower(?)) > 0
      OR instr(lower(COALESCE(city, '')), lower(?)) > 0
      OR instr(lower(COALESCE(niche, '')), lower(?)) > 0
      OR instr(lower(phone), lower(?)) > 0
    )`);
    params.push(parsed.data.q, parsed.data.q, parsed.data.q, parsed.data.q, parsed.data.q);
  }
  const orderBy = parsed.data.sort === 'score'
    ? 'score DESC, created_at DESC'
    : (parsed.data.sort === 'value' ? 'estimated_value_cents DESC, score DESC' : 'created_at DESC');

  const rows = await env.DB.prepare(`
    SELECT ${LEAD_COLUMNS.join(', ')} FROM leads
    WHERE ${conditions.join(' AND ')}
    ORDER BY ${orderBy} LIMIT 500
  `).bind(...params).all();
  const counts = await env.DB.prepare(`
    SELECT pipeline_stage AS stage, COUNT(*) AS count
    FROM leads WHERE tenant_id = ? GROUP BY pipeline_stage
  `).bind(auth.tenant.id).all();
  return json({ leads: rows.results, stages: counts.results, pipelineStages: PIPELINE_STAGES });
}

export async function handleUpdateLead(request, env, auth, leadId) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(leadId)) return json({ error: 'invalid_lead_id' }, 400);
  const input = await readJsonBody(request, patchSchema);
  if (!input) return json({ error: 'invalid_payload' }, 400);
  const current = await env.DB.prepare('SELECT pipeline_stage FROM leads WHERE id = ? AND tenant_id = ?')
    .bind(leadId, auth.tenant.id).first();
  if (!current) return json({ error: 'not_found' }, 404);
  const sets = [];
  const params = [];
  if (input.pipelineStage !== undefined) {
    sets.push('pipeline_stage = ?');
    params.push(input.pipelineStage);
  }
  if (input.notes !== undefined) {
    sets.push('notes = ?');
    params.push(input.notes);
  }
  if (input.estimatedValueCents !== undefined) {
    sets.push('estimated_value_cents = ?');
    params.push(input.estimatedValueCents);
  }
  if (input.nextFollowupAt !== undefined) {
    sets.push('next_followup_at = ?');
    params.push(input.nextFollowupAt);
  }
  sets.push('updated_at = ?');
  params.push(isoNow(), leadId, auth.tenant.id);
  await env.DB.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ? AND tenant_id = ?`)
    .bind(...params).run();
  if (input.pipelineStage && input.pipelineStage !== current.pipeline_stage) {
    await env.DB.prepare(`
      INSERT INTO audit_logs (id, tenant_id, actor_user_id, action, resource_type, resource_id, metadata_json, created_at)
      VALUES (?, ?, ?, 'stage_changed', 'lead', ?, ?, ?)
    `).bind(randomId(), auth.tenant.id, auth.user.id, leadId, JSON.stringify({
      from: current.pipeline_stage,
      to: input.pipelineStage,
    }), isoNow()).run();
  }
  const updated = await env.DB.prepare(`
    SELECT ${LEAD_COLUMNS.join(', ')} FROM leads WHERE id = ? AND tenant_id = ?
  `).bind(leadId, auth.tenant.id).first();
  return json({ lead: updated });
}
