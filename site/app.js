const WEBHOOK_URL = "https://n8n1.orderly.tec.br/webhook/prospect";

const form = document.getElementById("prospectForm");
const btn = document.getElementById("btnSubmit");
const statusBox = document.getElementById("statusBox");
const leadsList = document.getElementById("leadsList");
const badge = document.getElementById("counterBadge");

function showMsg(txt, isErr) {
  statusBox.className = isErr ? "status err" : "status ok";
  statusBox.textContent = txt;
}

function addCard(raw, i) {
  const d = raw && raw.fields ? raw.fields : (raw || {});
  const nome = d.Lead || d.empresa || "Empresa";
  const tel = d.Telefone || d.telefone || "";
  const msg = (d["Mensagem IA"] || d.mensagem || "").trim();
  const obs = d["Observações"] || d.site || "";

  let num = String(tel).replace(/\D/g, "");
  if (num && !num.startsWith("55")) {
    num = "55" + num;
  }

  const wa = d["Link WhatsApp"] || d.link_whatsapp || ("https://wa.me/" + num + "?text=" + encodeURIComponent(msg));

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
  copyBtn.addEventListener("click", () => {
    navigator.clipboard.writeText(msg);
    copyBtn.textContent = "Copiado!";
    setTimeout(() => {
      copyBtn.textContent = "Copiar texto";
    }, 1500);
  });

  const waLink = document.createElement("a");
  waLink.href = wa;
  waLink.target = "_blank";
  waLink.rel = "noopener noreferrer";
  waLink.className = "btn-wa";
  waLink.textContent = "Chamar no WhatsApp ↗";

  actions.appendChild(copyBtn);
  actions.appendChild(waLink);
  el.appendChild(h3);
  el.appendChild(meta);
  el.appendChild(body);
  el.appendChild(actions);
  leadsList.appendChild(el);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  btn.disabled = true;
  badge.textContent = "Buscando...";
  showMsg("Consultando Google Maps e gerando mensagens com IA...", false);

  try {
    const r = await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        estado: document.getElementById("estado").value,
        cidade: document.getElementById("cidade").value.trim(),
        segmento: document.getElementById("segmento").value,
        nicho: document.getElementById("nicho").value.trim()
      })
    });

    if (!r.ok) {
      throw new Error("HTTP " + r.status);
    }

    const res = await r.json();
    const lista = Array.isArray(res) ? res : (res && Array.isArray(res.data) ? res.data : []);
    leadsList.innerHTML = "";

    if (!lista.length) {
      badge.textContent = "0 leads";
      showMsg("Nenhum lead com telefone válido foi encontrado.", true);
      return;
    }

    lista.forEach((item, i) => addCard(item, i));
    badge.textContent = lista.length + " leads";
    showMsg(lista.length + " leads salvos no Airtable e carregados abaixo!", false);
  } catch (err) {
    badge.textContent = "Erro";
    showMsg("Erro ao conectar no n8n (" + err.message + "). Verifique se o workflow está Active e se /webhook/* tem Bypass no Cloudflare Access.", true);
  } finally {
    btn.disabled = false;
  }
});
