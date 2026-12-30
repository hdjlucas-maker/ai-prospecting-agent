const form = document.getElementById("prospectForm");
const btn = document.getElementById("btnSubmit");
const statusBox = document.getElementById("statusBox");
const leadsList = document.getElementById("leadsList");
const badge = document.getElementById("counterBadge");

function showMsg(txt, isErr = false) {
  statusBox.className = isErr ? "status err" : "status ok";
  statusBox.textContent = txt;
}

function addCard(raw, i) {
  const d = raw && raw.fields ? raw.fields : (raw || {});
  const nome = d.business_name || d.Lead || d.empresa || "Empresa";
  const tel = d.phone || d.Telefone || d.telefone || "";
  const msg = (d.pitch || d["Mensagem IA"] || d.mensagem || "").trim();
  const obs = d.website_url || d["Observações"] || d.site || "";
  const wa = "https://wa.me/" + String(d.phone_e164 || "").replace(/\D/g, "") +
    (msg ? "?text=" + encodeURIComponent(msg) : "");

  const el = document.createElement("div");
  el.className = "lead";

  const h3 = document.createElement("h3");
  h3.textContent = "#" + (i + 1) + " " + nome;

  const meta = document.createElement("div");
  meta.className = "lead-meta";
  meta.textContent = tel + (obs ? " • " + obs : "");

  const body = document.createElement("div");
  body.className = "lead-msg";
  body.textContent = msg;

  const actions = document.createElement("div");
  actions.className = "lead-actions";

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "btn-copy";
  copyBtn.textContent = "Copiar texto";
  copyBtn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(msg);
    copyBtn.textContent = "Copiado!";
    setTimeout(() => { copyBtn.textContent = "Copiar texto"; }, 1500);
  });

  const waLink = document.createElement("a");
  waLink.href = wa;
  waLink.target = "_blank";
  waLink.rel = "noopener noreferrer";
  waLink.className = "btn-wa";
  waLink.textContent = "Chamar no WhatsApp ↗";

  actions.append(copyBtn, waLink);
  el.append(h3, meta, body, actions);
  leadsList.appendChild(el);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: {"Content-Type": "application/json", ...(options.headers || {})},
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) location.href = "/acesso.html";
    throw new Error(data.error || "Falha na solicitação (HTTP " + response.status + ").");
  }
  return data;
}

async function waitForJob(jobId) {
  const started = Date.now();
  while (Date.now() - started < 180000) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    const data = await api("/api/prospect/" + encodeURIComponent(jobId), {method: "GET", headers: {}});
    const state = data.job.state;
    badge.textContent = state === "processing" ? "Processando..." : state;
    if (state === "completed") {
      const leads = data.leads || [];
      leadsList.replaceChildren();
      if (!leads.length) {
        showMsg("A busca terminou, mas não encontrou novos leads válidos.", true);
      } else {
        leads.forEach(addCard);
        showMsg(leads.length + " leads salvos no CRM D1. O Airtable continua recebendo os registros pelo fluxo n8n.");
      }
      badge.textContent = leads.length + " leads";
      return;
    }
    if (state === "failed") throw new Error(data.job.error_message || "A prospecção falhou no n8n.");
    showMsg("Prospecção em andamento. O resultado será carregado automaticamente.");
  }
  throw new Error("A busca ainda está em processamento. Recarregue a página em instantes para consultar o status.");
}

async function initialize() {
  try {
    const data = await api("/api/auth/me", {method: "GET", headers: {}});
    showMsg("Conectado como " + data.user.email + ". Pronto para prospectar.");
  } catch {
    form.querySelectorAll("input, select, button").forEach(el => { el.disabled = true; });
    showMsg("Faça login ou crie sua conta para iniciar uma prospecção.", true);
  }
}

let pendingIdempotencyKey = null;
let pendingRequestSignature = null;

form.addEventListener("submit", async event => {
  event.preventDefault();
  btn.disabled = true;
  badge.textContent = "Enviando...";
  leadsList.replaceChildren();
  showMsg("Registrando solicitação e iniciando a busca...");
  const payload = {
    estado: document.getElementById("estado").value,
    cidade: document.getElementById("cidade").value.trim(),
    segmento: document.getElementById("segmento").value,
    nicho: document.getElementById("nicho").value.trim(),
  };
  const signature = JSON.stringify(payload);
  if (!pendingIdempotencyKey || pendingRequestSignature !== signature) {
    pendingIdempotencyKey = crypto.randomUUID();
    pendingRequestSignature = signature;
  }
  try {
    const data = await api("/api/prospect", {
      method: "POST",
      headers: {"Idempotency-Key": pendingIdempotencyKey},
      body: JSON.stringify(payload),
    });
    await waitForJob(data.job.id);
    pendingIdempotencyKey = null;
    pendingRequestSignature = null;
  } catch (error) {
    badge.textContent = "Erro";
    showMsg(error.message, true);
  } finally {
    btn.disabled = false;
  }
});

initialize();
