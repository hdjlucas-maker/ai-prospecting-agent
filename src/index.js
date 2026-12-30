import { onRequestGet as getHealth } from "../functions/api/health.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return getHealth({ request, env, params: {}, waitUntil: (promise) => ctx.waitUntil(promise) });
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json(
        { ok: false, error: "Endpoint não encontrado." },
        {
          status: 404,
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }

    return env.ASSETS.fetch(request);
  },
};
