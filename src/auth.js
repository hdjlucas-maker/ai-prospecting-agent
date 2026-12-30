const ITERATIONS = 310000;
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const COOKIE = "__Host-delta_session";
const enc = new TextEncoder();
const DUMMY_HASH = "pbkdf2-sha256$310000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = value => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
const random = (n = 32) => b64(crypto.getRandomValues(new Uint8Array(n)));
const hash = async value => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value))));
const json = (body, status = 200, headers = {}) => Response.json(body, {status, headers: {"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", ...headers}});
const emailValid = email => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const passValid = p => typeof p === "string" && p.length >= 12 && p.length <= 128;
const clean = (s, max) => typeof s === "string" ? s.trim().slice(0,max) : "";
const cookie = (token, age) => COOKIE + "=" + token + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + age;

async function passwordHash(password, salt = random(16), rounds = ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2", hash:"SHA-256", salt:unb64(salt), iterations:rounds}, key, 256);
  return "pbkdf2-sha256$" + rounds + "$" + salt + "$" + b64(new Uint8Array(bits));
}
async function verify(password, stored) {
  try {
    const [alg, rounds, salt, expected] = stored.split("$");
    if (alg !== "pbkdf2-sha256" || !Number.isInteger(Number(rounds)) || Number(rounds) < 310000 || Number(rounds) > 1000000) return false;
    const actual = await passwordHash(password, salt, Number(rounds));
    let diff = actual.length ^ stored.length;
    for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ stored.charCodeAt(i);
    return diff === 0 && expected.length === 43;
  } catch { return false; }
}
async function body(request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > 4096) return null;
  try { const data = JSON.parse(text); return data && typeof data === "object" && !Array.isArray(data) ? data : null; } catch { return null; }
}
function sameOrigin(request) {
  return request.headers.get("origin") === new URL(request.url).origin;
}
async function throttle(db, key) {
  const now = Math.floor(Date.now()/1000), start = now - 900;
  const row = await db.prepare("INSERT INTO auth_rate_limits(key_hash,window_start,attempts) VALUES(?,?,1) ON CONFLICT(key_hash) DO UPDATE SET attempts=CASE WHEN window_start <= ? THEN 1 ELSE attempts+1 END, window_start=CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END RETURNING attempts").bind(await hash(key), now, start, start).first();
  return row.attempts <= 5;
}
export async function getSession(db, request) {
  const token = request.headers.get("cookie")?.split(";").map(s=>s.trim()).find(s=>s.startsWith(COOKIE+"="))?.slice(COOKIE.length+1);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return db.prepare("SELECT s.id AS session_id,u.id,u.email,u.name,s.active_tenant_id FROM sessions s JOIN users u ON u.id=s.user_id JOIN tenant_users m ON m.user_id=u.id AND m.tenant_id=s.active_tenant_id WHERE s.token_hash=? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(await hash(token)).first();
}
async function issue(db, userId, tenantId) {
  const token=random(), expires=new Date(Date.now()+SESSION_SECONDS*1000).toISOString();
  await db.prepare("INSERT INTO sessions(id,user_id,token_hash,active_tenant_id,expires_at) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),userId,await hash(token),tenantId,expires).run();
  return token;
}
export async function auth(request, env) {
  const url=new URL(request.url), path=url.pathname, db=env.DB;
  if (!db) return json({ok:false,error:"Banco indisponível."},503);
  if (path === "/api/auth/me" && request.method === "GET") {
    const s=await getSession(db,request);
    return s ? json({ok:true,user:{id:s.id,email:s.email,name:s.name,tenantId:s.active_tenant_id}}) : json({ok:false,error:"Não autenticado."},401);
  }
  if (path === "/api/auth/tenants" && request.method === "GET") {
    const s=await getSession(db,request);
    if (!s) return json({ok:false,error:"Não autenticado."},401);
    const result=await db.prepare("SELECT t.id,t.name,t.slug,m.role FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? ORDER BY t.created_at,t.name").bind(s.id).all();
    return json({ok:true,tenants:result.results || [],activeTenantId:s.active_tenant_id});
  }
  if (path === "/api/auth/tenant") {
    if (request.method !== "POST") return json({ok:false,error:"Método não permitido."},405);
    if (!sameOrigin(request)) return json({ok:false,error:"Origem inválida."},403);
    const s=await getSession(db,request);
    if (!s) return json({ok:false,error:"Não autenticado."},401);
    const data=await body(request);
    const tenantId=typeof data?.tenantId === "string" ? data.tenantId : "";
    if (!/^[A-Za-z0-9-]{1,64}$/.test(tenantId)) return json({ok:false,error:"Tenant inválido."},400);
    const changed=await db.prepare("UPDATE sessions SET active_tenant_id=? WHERE id=? AND user_id=? AND EXISTS (SELECT 1 FROM tenant_users WHERE tenant_id=? AND user_id=?) RETURNING active_tenant_id").bind(tenantId,s.session_id,s.id,tenantId,s.id).first();
    if (!changed) return json({ok:false,error:"Você não tem acesso a essa organização."},403);
    return json({ok:true,activeTenantId:changed.active_tenant_id});
  }
  if (!["/api/auth/register","/api/auth/login","/api/auth/logout"].includes(path)) return null;
  if (request.method !== "POST") return json({ok:false,error:"Método não permitido."},405);
  if (!sameOrigin(request)) return json({ok:false,error:"Origem inválida."},403);
  if (path === "/api/auth/logout") {
    const s=await getSession(db,request);
    if (s) await db.prepare("DELETE FROM sessions WHERE id=?").bind(s.session_id).run();
    return json({ok:true},200,{"Set-Cookie":cookie("",0)});
  }
  const data=await body(request);
  if (!data) return json({ok:false,error:"Dados inválidos."},400);
  const email=typeof data.email === "string" ? data.email.trim().toLowerCase() : "", password=data.password;
  if (enc.encode(email).length > 254 || !emailValid(email) || !passValid(password) || enc.encode(password).length > 512) return json({ok:false,error:"E-mail ou senha inválidos."},400);
  const ip=request.headers.get("CF-Connecting-IP") || "unknown";
  const allowed=await throttle(db,"ip:"+ip+":"+path);
  if (!allowed) return json({ok:false,error:"Muitas tentativas. Tente novamente em alguns minutos."},429);
  if (path === "/api/auth/register") {
    const name=clean(data.name,120), company=clean(data.company,120);
    if (!name || !company) return json({ok:false,error:"Informe nome e empresa."},400);
    const existing=await db.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
    if (existing) return json({ok:false,error:"Não foi possível concluir o cadastro."},409);
    const userId=crypto.randomUUID(), tenantId=crypto.randomUUID(), pass=await passwordHash(password);
    try {
      await db.batch([
        db.prepare("INSERT INTO users(id,email,name,password_hash) VALUES(?,?,?,?)").bind(userId,email,name,pass),
        db.prepare("INSERT INTO tenants(id,name,slug,owner_user_id) VALUES(?,?,?,?)").bind(tenantId,company,"org-"+tenantId,userId),
        db.prepare("INSERT INTO tenant_users(tenant_id,user_id,role) VALUES(?,?,'owner')").bind(tenantId,userId)
      ]);
    } catch (e) {
      if (String(e).includes("UNIQUE")) return json({ok:false,error:"Não foi possível concluir o cadastro."},409);
      throw e;
    }
    const token=await issue(db,userId,tenantId);
    return json({ok:true,user:{id:userId,email,name,tenantId}},201,{"Set-Cookie":cookie(token,SESSION_SECONDS)});
  }
  const user=await db.prepare("SELECT u.id,u.email,u.name,u.password_hash,t.tenant_id FROM users u LEFT JOIN tenant_users t ON t.user_id=u.id WHERE u.email=? ORDER BY t.created_at,t.tenant_id LIMIT 1").bind(email).first();
  const validPassword = await verify(password,user?.password_hash || DUMMY_HASH);
  if (!user?.password_hash || !validPassword) {
    return json({ok:false,error:"E-mail ou senha inválidos."},401);
  }
  const token=await issue(db,user.id,user.tenant_id);
  return json({ok:true,user:{id:user.id,email:user.email,name:user.name,tenantId:user.tenant_id}},200,{"Set-Cookie":cookie(token,SESSION_SECONDS)});
}
