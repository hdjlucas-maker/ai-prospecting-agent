import worker from "../../src/index.js";

/**
 * Cloudflare Pages catch-all for API routes.
 * The existing application router remains the source of truth for API behavior.
 */
export async function onRequest(context) {
  const {request, env, waitUntil} = context;

  return worker.fetch(request, env, {
    waitUntil: promise => waitUntil(promise),
  });
}
