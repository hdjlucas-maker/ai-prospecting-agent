import { getSession } from "./auth.js";

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const stages = new Set(["new", "contacted", "negotiation", "proposal", "won", "lost"]);

function sameOrigin(request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

export async function handleCrm(request, env) {
  const url = new URL(request.url);
  const session = await getSession(env.DB, request);
  if (!session) return json({ ok: false, error: "Não autenticado." }, 401);

  if (url.pathname === "/api/crm/leads" && request.method === "GET") {
    const stage = url.searchParams.get("stage");
    if (stage && !stages.has(stage)) return json({ ok: false, error: "Etapa inválida." }, 400);
    const query = stage
      ? env.DB.prepare("SELECT id,business_name,phone,phone_e164,city,state_code,segment,niche,website_url,pitch,pipeline_stage,next_followup_at,created_at,updated_at FROM leads WHERE tenant_id=? AND pipeline_stage=? ORDER BY updated_at DESC LIMIT 500").bind(session.active_tenant_id, stage)
      : env.DB.prepare("SELECT id,business_name,phone,phone_e164,city,state_code,segment,niche,website_url,pitch,pipeline_stage,next_followup_at,created_at,updated_at FROM leads WHERE tenant_id=? ORDER BY updated_at DESC LIMIT 500").bind(session.active_tenant_id);
    const result = await query.all();
    return json({ ok: true, leads: result.results || [] });
  }

  if (url.pathname === "/api/crm/summary" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT pipeline_stage,COUNT(*) AS total FROM leads WHERE tenant_id=? GROUP BY pipeline_stage").bind(session.active_tenant_id).all();
    const totals = Object.fromEntries([...stages].map(stage => [stage, 0]));
    for (const row of result.results || []) totals[row.pipeline_stage] = row.total;
    return json({ ok: true, totals, total: Object.values(totals).reduce((a, b) => a + b, 0) });
  }

  const leadMatch = url.pathname.match(/^\/api\/crm\/leads\/([A-Za-z0-9-]{1,64})$/);
  if (leadMatch && request.method === "PATCH") {
    if (!sameOrigin(request)) return json({ ok: false, error: "Origem inválida." }, 403);
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return json({ ok: false, error: "Dados inválidos." }, 400);
    }
    const raw = await request.text();
    if (raw.length > 2048) return json({ ok: false, error: "Dados inválidos." }, 400);
    let input;
    try { input = JSON.parse(raw); } catch { return json({ ok: false, error: "Dados inválidos." }, 400); }
    if (!input || typeof input !== "object" || Array.isArray(input) || !stages.has(input.pipeline_stage)) {
      return json({ ok: false, error: "Etapa inválida." }, 400);
    }
    const updated = await env.DB.prepare("UPDATE leads SET pipeline_stage=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND tenant_id=? RETURNING id,pipeline_stage,updated_at")
      .bind(input.pipeline_stage, leadMatch[1], session.active_tenant_id).first();
    if (!updated) return json({ ok: false, error: "Lead não encontrado." }, 404);
    return json({ ok: true, lead: updated });
  }

  return null;
}
