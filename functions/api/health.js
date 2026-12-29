/**
 * Delta B2B — verificação interna da API e do binding D1.
 * GET /api/health
 *
 * Não retorna dados, IDs ou detalhes de infraestrutura.
 */
export async function onRequestGet({ env }) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };

  if (!env.DB) {
    return Response.json(
      { ok: false, database: "unavailable", error: "D1 binding DB não configurado." },
      { status: 503, headers },
    );
  }

  try {
    await env.DB.prepare("SELECT 1 AS ok").first();

    return Response.json(
      { ok: true, database: "connected" },
      { status: 200, headers },
    );
  } catch {
    return Response.json(
      { ok: false, database: "error", error: "Não foi possível consultar o banco." },
      { status: 503, headers },
    );
  }
}
