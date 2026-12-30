import { normalizeBrazilianPhone } from "./lead-utils.js";

const clean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";

function validateRequest(input) {
  const tenantId = clean(input?.tenantId, 128);
  const requestedByUserId = clean(input?.requestedByUserId, 128);
  const stateCode = typeof input?.stateCode === "string" ? input.stateCode.trim().toUpperCase() : "";
  const city = clean(input?.city, 120);
  const segment = clean(input?.segment, 80);
  const niche = clean(input?.niche, 120);
  const idempotencyKey = typeof input?.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";

  if (!tenantId || !requestedByUserId || !/^[A-Z]{2}$/.test(stateCode) ||
      !city || !segment || !niche || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    return null;
  }

  return {tenantId, requestedByUserId, stateCode, city, segment, niche, idempotencyKey};
}

function samePayload(job, input) {
  return job.requested_by_user_id === input.requestedByUserId &&
    job.state_code === input.stateCode &&
    job.city === input.city &&
    job.segment === input.segment &&
    job.niche === input.niche;
}

/**
 * tenantId and requestedByUserId must come from the authenticated server-side session,
 * never directly from request JSON.
 */
export async function createExtractionJob(db, input) {
  const data = validateRequest(input);
  if (!data) return {ok: false, code: "INVALID_REQUEST"};

  const id = crypto.randomUUID();
  let job;

  try {
    job = await db.prepare(`
      INSERT INTO extraction_jobs (
        id, tenant_id, requested_by_user_id, state_code, city, segment, niche, idempotency_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id, idempotency_key) DO NOTHING
      RETURNING *
    `).bind(
      id, data.tenantId, data.requestedByUserId, data.stateCode,
      data.city, data.segment, data.niche, data.idempotencyKey
    ).first();
  } catch (error) {
    if (String(error).includes("daily extraction limit exceeded")) {
      return {ok: false, code: "DAILY_LIMIT"};
    }
    throw error;
  }

  if (job) return {ok: true, created: true, job};

  const existing = await db.prepare(`
    SELECT * FROM extraction_jobs WHERE tenant_id = ? AND idempotency_key = ? LIMIT 1
  `).bind(data.tenantId, data.idempotencyKey).first();

  if (!existing) throw new Error("Idempotency record could not be recovered.");
  if (!samePayload(existing, data)) return {ok: false, code: "IDEMPOTENCY_CONFLICT"};

  if (existing.state === "failed") {
    const retried = await db.prepare(`
      UPDATE extraction_jobs
      SET state = 'queued', error_message = NULL, started_at = NULL, finished_at = NULL
      WHERE id = ? AND tenant_id = ? AND state = 'failed'
      RETURNING *
    `).bind(existing.id, data.tenantId).first();
    if (retried) return {ok: true, created: false, retry: true, job: retried};
  }

  return {ok: true, created: false, retry: false, job: existing};
}

export async function claimExtractionJob(db, tenantId, jobId) {
  const tenant = clean(tenantId, 128), id = clean(jobId, 128);
  if (!tenant || !id) return {ok: false, code: "INVALID_REQUEST"};

  const claimed = await db.prepare(`
    UPDATE extraction_jobs
    SET state = 'processing', started_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id = ? AND tenant_id = ? AND state = 'queued'
    RETURNING *
  `).bind(id, tenant).first();

  if (claimed) return {ok: true, claimed: true, job: claimed};

  const existing = await db.prepare(`
    SELECT * FROM extraction_jobs WHERE id = ? AND tenant_id = ? LIMIT 1
  `).bind(id, tenant).first();

  if (!existing) return {ok: false, code: "NOT_FOUND"};
  return {ok: true, claimed: false, job: existing};
}

export async function completeExtractionJob(db, tenantId, jobId, resultCount) {
  const tenant = clean(tenantId, 128), id = clean(jobId, 128);
  if (!tenant || !id || !Number.isInteger(resultCount) || resultCount < 0 || resultCount > 10) {
    return {ok: false, code: "INVALID_REQUEST"};
  }

  const completed = await db.prepare(`
    UPDATE extraction_jobs
    SET state = 'completed', result_count = ?,
        finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id = ? AND tenant_id = ? AND state = 'processing'
    RETURNING *
  `).bind(resultCount, id, tenant).first();

  if (completed) return {ok: true, changed: true, job: completed};

  const existing = await db.prepare(`
    SELECT * FROM extraction_jobs WHERE id = ? AND tenant_id = ? LIMIT 1
  `).bind(id, tenant).first();

  if (!existing) return {ok: false, code: "NOT_FOUND"};
  if (existing.state === "completed") return {ok: true, changed: false, job: existing};
  return {ok: false, code: "INVALID_STATE", job: existing};
}

export async function failExtractionJob(db, tenantId, jobId, message) {
  const tenant = clean(tenantId, 128), id = clean(jobId, 128);
  const safeMessage = clean(message, 500);
  if (!tenant || !id) return {ok: false, code: "INVALID_REQUEST"};

  const failed = await db.prepare(`
    UPDATE extraction_jobs
    SET state = 'failed', error_message = ?,
        finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id = ? AND tenant_id = ? AND state IN ('queued','processing')
    RETURNING *
  `).bind(safeMessage || "Extraction failed.", id, tenant).first();

  if (failed) return {ok: true, changed: true, job: failed};

  const existing = await db.prepare(`
    SELECT * FROM extraction_jobs WHERE id = ? AND tenant_id = ? LIMIT 1
  `).bind(id, tenant).first();

  if (!existing) return {ok: false, code: "NOT_FOUND"};
  if (existing.state === "failed") return {ok: true, changed: false, job: existing};
  return {ok: false, code: "INVALID_STATE", job: existing};
}


export async function getExtractionJob(db, tenantId, jobId) {
  return db.prepare("SELECT * FROM extraction_jobs WHERE tenant_id = ? AND id = ? LIMIT 1")
    .bind(tenantId, jobId).first();
}

/**
 * Called only after validating the private n8n callback secret.
 * Tenant ownership is resolved from the stored job, never from callback input.
 */
export async function persistExtractionResults(db, jobId, leads) {
  if (typeof jobId !== "string" || !Array.isArray(leads) || leads.length > 10) {
    return {ok: false, code: "INVALID_CALLBACK"};
  }

  const job = await db.prepare("SELECT * FROM extraction_jobs WHERE id = ? LIMIT 1").bind(jobId).first();
  if (!job) return {ok: false, code: "NOT_FOUND"};
  if (job.state === "completed") return {ok: true, duplicate: true, job};
  if (job.state !== "processing") return {ok: false, code: "INVALID_STATE"};

  const statements = [];
  for (const item of leads) {
    const lead = item && typeof item === "object" ? item : {};
    const businessName = clean(lead.businessName, 200);
    const phone = clean(lead.phone, 40);
    const phoneE164 = normalizeBrazilianPhone(phone);
    if (!businessName || !phoneE164) continue;

    const rating = Number.isFinite(Number(lead.rating)) ? Number(lead.rating) : null;
    const reviewCount = Number.isInteger(Number(lead.reviewCount)) && Number(lead.reviewCount) >= 0
      ? Number(lead.reviewCount) : null;

    statements.push(db.prepare(`
      INSERT INTO leads (
        id, tenant_id, extraction_job_id, business_name, phone, phone_e164,
        city, state_code, segment, niche, website_url, digital_gap, pitch,
        source, source_payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'google_maps', ?)
      ON CONFLICT(tenant_id, phone_e164) DO NOTHING
    `).bind(
      crypto.randomUUID(), job.tenant_id, job.id, businessName, phone, phoneE164,
      job.city, job.state_code, job.segment, job.niche,
      clean(lead.website, 500) || null,
      clean(lead.digitalGap, 500) || null,
      clean(lead.message, 2000) || null,
      JSON.stringify({rating, reviewCount})
    ));
  }

  let inserted = 0;
  if (statements.length) {
    const results = await db.batch(statements);
    inserted = results.reduce((total, result) => total + (result.meta?.changes || 0), 0);
  }

  const completed = await completeExtractionJob(db, job.tenant_id, job.id, inserted);
  if (!completed.ok) return completed;
  return {ok: true, inserted, job: completed.job};
}


export async function failExtractionJobById(db, jobId, message) {
  const id = clean(jobId, 128);
  if (!id) return {ok: false, code: "INVALID_REQUEST"};
  const job = await db.prepare("SELECT tenant_id FROM extraction_jobs WHERE id = ? LIMIT 1").bind(id).first();
  if (!job) return {ok: false, code: "NOT_FOUND"};
  return failExtractionJob(db, job.tenant_id, id, message);
}
