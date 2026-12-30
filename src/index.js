import { onRequestGet as getHealth } from "../functions/api/health.js";
import { auth } from "./auth.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health" && request.method === "GET") {
      return getHealth({ request, env, params: {}, waitUntil: (promise) => ctx.waitUntil(promise) });
    }
    if (url.pathname.startsWith("/api/auth/")) {
      try {
        const response = await auth(request, env);
        if (response) return response;
      } catch (error) {
        console.error("Auth request failed", error);
        return Response.json({ok:false,error:"Falha interna."},{status:500,headers:{"Cache-Control":"no-store"}});
      }
    }
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ok:false,error:"Endpoint não encontrado."},{status:404,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
    }
    return env.ASSETS.fetch(request);
  },
};
