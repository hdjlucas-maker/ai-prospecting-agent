import { clientIp, sha256Hex } from './http.js';

const WINDOW_SECONDS = 300;

export async function consumeRateLimit(request, env, scope, maxAttempts = 10, windowSeconds = WINDOW_SECONDS) {
  const key = `${scope}:${clientIp(request)}`;
  const keyHash = await sha256Hex(key);
  const windowStart = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds;
  const row = await env.DB.prepare(`
    INSERT INTO auth_rate_limits (key_hash, window_start, attempts)
    VALUES (?, ?, 1)
    ON CONFLICT(key_hash) DO UPDATE SET
      window_start = CASE
        WHEN auth_rate_limits.window_start < excluded.window_start - ?
        THEN excluded.window_start
        ELSE auth_rate_limits.window_start
      END,
      attempts = CASE
        WHEN auth_rate_limits.window_start < excluded.window_start - ?
        THEN 1
        ELSE auth_rate_limits.attempts + 1
      END
    RETURNING attempts, window_start
  `).bind(keyHash, windowStart, windowSeconds, windowSeconds).first();

  return Number(row?.attempts ?? 1) <= maxAttempts;
}
