import { onRequestGet as getHealth } from "../functions/api/health.js";
import { auth, getSession } from "./auth.js";
import {
  claimExtractionJob,
  completeExtractionJob,
  createExtractionJob,
  failExtractionJob,
  failExtractionJobById,
  getExtractionJob,
  persistExtractionResults,
} from "./extraction-jobs.js";

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
});

async function readJson(request, maxBytes = 8192) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > maxBytes) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function sameOrigin(request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}

async function constantTimeSecretMatches(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string" || !expected) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(received)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

async function startProspection(request, env, ctx) {
  if (!sameOrigin(request)) return json({ok: false, error: "Origem inválida."}, 403);
  const session = await getSession(env.DB, request);
  if (!session) return json({ok: false, error: "Faça login para prospectar."}, 401);
  if (!env.N8N_WEBHOOK_SECRET) return json({ok: false, error: "Integração n8n não configurada."}, 503);

  const input = await readJson(request, 4096);
  if (!input) return json({ok: false, error: "Dados inválidos."}, 400);

  const idempotencyKey = request.headers.get("Idempotency-Key") || "";
  const jobInput = {
    tenantId: session.active_tenant_id,
    requestedByUserId: session.id,
    stateCode: input.estado,
    city: input.cidade,
    segment: input.segmento,
    niche: input.nicho,
    idempotencyKey,
  };
  const created = await createExtractionJob(env.DB, jobInput);
  if (!created.ok) {
    const status = created.code === "DAILY_LIMIT" ? 429 :
      created.code === "IDEMPOTENCY_CONFLICT" ? 409 : 400;
    return json({ok: false, error: created.code}, status);
  }

  if (created.created || created.retry) {
    const claim = await claimExtractionJob(env.DB, session.active_tenant_id, created.job.id);
    if (!claim.ok || !claim.claimed) return json({ok: false, error: "Não foi possível iniciar a prospecção."}, 409);

    const webhookUrl = env.N8N_WEBHOOK_URL || "https://n8n1.orderly.tec.br/webhook/prospect";
    ctx.waitUntil((async () => {
      try {
        const response = await fetch(webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Delta-Webhook-Secret": env.N8N_WEBHOOK_SECRET,
          },
          body: JSON.stringify({
            jobId: created.job.id,
            estado: jobInput.stateCode,
            cidade: jobInput.city,
            segmento: jobInput.segment,
            nicho: jobInput.niche,
          }),
        });
        if (!response.ok) {
          await failExtractionJob(env.DB, session.active_tenant_id, created.job.id, "n8n HTTP " + response.status);
        }
      } catch (error) {
        await failExtractionJob(env.DB, session.active_tenant_id, created.job.id, String(error).slice(0, 400));
      }
    })());
  }

  return json({
    ok: true,
    job: {id: created.job.id, state: created.job.state || "queued"},
    duplicate: !created.created && !created.retry,
    retry: !!created.retry,
  }, created.created || created.retry ? 202 : 200);
}

async function getProspectionStatus(request, env, jobId) {
  const session = await getSession(env.DB, request);
  if (!session) return json({ok: false, error: "Não autenticado."}, 401);
  const job = await getExtractionJob(env.DB, session.active_tenant_id, jobId);
  if (!job) return json({ok: false, error: "Job não encontrado."}, 404);
  const leads = job.state === "completed"
    ? await env.DB.prepare("SELECT id, business_name, phone, phone_e164, website_url, pitch FROM leads WHERE tenant_id = ? AND extraction_job_id = ? ORDER BY created_at").bind(session.active_tenant_id, job.id).all()
    : {results: []};
  return json({ok: true, job, leads: leads.results || []});
}

async function n8nCallback(request, env) {
  if (request.method !== "POST") return json({ok: false, error: "Método não permitido."}, 405);
  const valid = await constantTimeSecretMatches(
    request.headers.get("X-Delta-Callback-Secret"),
    env.N8N_CALLBACK_SECRET,
  );
  if (!valid) return json({ok: false, error: "Não autorizado."}, 401);

  const input = await readJson(request, 65536);
  if (!input || typeof input.jobId !== "string") {
    return json({ok: false, error: "Callback inválido."}, 400);
  }

  if (typeof input.error === "string" && input.error.trim()) {
    const failed = await failExtractionJobById(env.DB, input.jobId, input.error);
    return failed.ok ? json({ok: true, failed: true}) : json({ok: false, error: failed.code}, failed.code === "NOT_FOUND" ? 404 : 409);
  }
  if (!Array.isArray(input.leads)) return json({ok: false, error: "Callback inválido."}, 400);

  let result;
  try {
    result = await persistExtractionResults(env.DB, input.jobId, input.leads);
  } catch (error) {
    await failExtractionJobById(env.DB, input.jobId, "Falha ao salvar resultados no D1: " + String(error).slice(0, 350));
    console.error("n8n callback persistence failed", error);
    return json({ok: false, error: "PERSISTENCE_FAILED"}, 500);
  }
  if (!result.ok) {
    const status = result.code === "NOT_FOUND" ? 404 : result.code === "INVALID_STATE" ? 409 : 400;
    return json({ok: false, error: result.code}, status);
  }
  return json({ok: true, inserted: result.inserted || 0, duplicate: !!result.duplicate});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        return getHealth({request, env, params: {}, waitUntil: promise => ctx.waitUntil(promise)});
      }

      if (url.pathname.startsWith("/api/auth/")) {
        const response = await auth(request, env);
        if (response) return response;
      }

      if (url.pathname === "/api/prospect" && request.method === "POST") {
        if (!env.DB) return json({ok: false, error: "Banco indisponível."}, 503);
        return await startProspection(request, env, ctx);
      }

      const statusMatch = url.pathname.match(/^\/api\/prospect\/([A-Za-z0-9-]{1,64})$/);
      if (statusMatch && request.method === "GET") {
        if (!env.DB) return json({ok: false, error: "Banco indisponível."}, 503);
        return await getProspectionStatus(request, env, statusMatch[1]);
      }

      if (url.pathname === "/api/internal/n8n/callback") {
        if (!env.DB) return json({ok: false, error: "Banco indisponível."}, 503);
        return await n8nCallback(request, env);
      }

      if (url.pathname.startsWith("/api/")) {
        return json({ok: false, error: "Endpoint não encontrado."}, 404);
      }

      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error("Worker request failed", error);
      return json({ok: false, error: "Falha interna."}, 500);
    }
  },
};
