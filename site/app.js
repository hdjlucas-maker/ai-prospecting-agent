(function () {
  const form = document.getElementById('prospectForm');
  const btn = document.getElementById('btnSubmit');
  const statusBox = document.getElementById('statusBox');
  const leadsList = document.getElementById('leadsList');
  const badge = document.getElementById('counterBadge');

  let pollTimer = null;

  function showMsg(txt, isErr) {
    statusBox.className = isErr ? 'status err' : 'status ok';
    statusBox.textContent = txt;
  }

  function safeWhatsAppUrl(url, pitch, phone) {
    if (typeof url === 'string' && /^https:\/\/wa\.me\/[0-9]{10,15}(\?text=.*)?$/.test(url)) return url;
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return null;
    return `https://wa.me/${digits}?text=${encodeURIComponent(pitch || '')}`;
  }

  function addCard(lead, i) {
    const nome = lead.business_name || 'Empresa';
    const tel = lead.phone || '';
    const msg = lead.pitch || '';
    const obs = lead.address || lead.website_url || '';
    const wa = safeWhatsAppUrl(lead.whatsapp_url, msg, lead.phone_e164);

    const el = document.createElement('div');
    el.className = 'lead';

    const h3 = document.createElement('h3');
    h3.textContent = '#' + (i + 1) + ' ' + nome;

    const meta = document.createElement('div');
    meta.className = 'lead-meta';
    meta.textContent = tel + (obs ? ' • ' + obs : '');

    const body = document.createElement('div');
    body.className = 'lead-msg';
    body.textContent = msg;

    const actions = document.createElement('div');
    actions.className = 'lead-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-copy';
    copyBtn.textContent = 'Copiar texto';
    copyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(msg);
      copyBtn.textContent = 'Copiado!';
      setTimeout(() => { copyBtn.textContent = 'Copiar texto'; }, 1500);
    });
    actions.appendChild(copyBtn);

    if (wa) {
      const waLink = document.createElement('a');
      waLink.href = wa;
      waLink.target = '_blank';
      waLink.rel = 'noopener noreferrer';
      waLink.className = 'btn-wa';
      waLink.textContent = 'Chamar no WhatsApp ↗';
      actions.appendChild(waLink);
    }

    el.appendChild(h3);
    el.appendChild(meta);
    el.appendChild(body);
    el.appendChild(actions);
    leadsList.appendChild(el);
  }

  function renderStatus(status) {
    leadsList.textContent = '';
    if (!status.leads || !status.leads.length) {
      badge.textContent = status.job.state === 'completed' ? '0 leads' : 'Processando...';
      return;
    }
    status.leads.forEach(addCard);
    badge.textContent = status.leads.length + ' leads';
  }

  async function pollJob(jobId, attemptsLeft) {
    try {
      const res = await fetch('/api/prospect/' + encodeURIComponent(jobId), { credentials: 'same-origin' });
      if (res.status === 401) { location.href = '/acesso.html'; return; }
      const status = await res.json();
      if (!res.ok) throw new Error(status.error || 'erro');
      renderStatus(status);
      showMsg('Saldo do ciclo: ' + status.quota.jobsUsed + '/' + status.quota.jobsLimit + ' buscas e ' + status.quota.leadsUsed + '/' + status.quota.leadsLimit + ' leads.', false);
      if (status.job.state === 'completed' || status.job.state === 'failed') {
        if (status.job.state === 'failed') {
          showMsg('A busca falhou. Tente novamente mais tarde.', true);
        }
        return;
      }
      if (attemptsLeft <= 0) {
        showMsg('A busca ainda está sendo processada. Recarregue em instantes.', false);
        return;
      }
      pollTimer = setTimeout(() => pollJob(jobId, attemptsLeft - 1), 2500);
    } catch (err) {
      showMsg('Erro ao acompanhar a busca (' + err.message + ').', true);
    }
  }

  async function loadSession() {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (res.status === 401) {
        location.href = '/acesso';
        return null;
      }
      const data = await res.json();
      const nav = document.getElementById('topNav');
      const navLogin = document.getElementById('navLogin');
      if (nav && data.user) {
        if (navLogin) navLogin.remove();
        if (data.isMaster) {
          const masterLink = document.createElement('a');
          masterLink.href = '/master';
          masterLink.className = 'crm-btn';
          masterLink.style.borderColor = '#10b981';
          masterLink.textContent = 'Painel Master';
          nav.appendChild(masterLink);
        }
        const logoutBtn = document.createElement('button');
        logoutBtn.type = 'button';
        logoutBtn.className = 'crm-btn';
        logoutBtn.style.cursor = 'pointer';
        logoutBtn.textContent = 'Sair';
        logoutBtn.addEventListener('click', async () => {
          await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
          location.href = '/acesso';
        });
        nav.appendChild(logoutBtn);
      }
      if (!data.access || !data.access.active) {
        btn.disabled = true;
        form.style.display = 'none';
        statusBox.className = 'status err';
        statusBox.textContent = '';
        const p = document.createElement('p');
        p.style.margin = '0 0 12px 0';
        p.textContent = 'Sua assinatura não está ativa. Libere o acesso para fazer buscas.';
        statusBox.appendChild(p);

        const actions = document.createElement('div');
        actions.style.display = 'flex';
        actions.style.flexDirection = 'column';
        actions.style.gap = '8px';

        const link = document.createElement('a');
        link.href = '/planos';
        link.className = 'btn-wa';
        link.style.display = 'block';
        link.style.textAlign = 'center';
        link.style.padding = '10px 14px';
        link.textContent = 'Ver planos';
        actions.appendChild(link);

        if (data.isMaster) {
          const masterBtn = document.createElement('a');
          masterBtn.href = '/master';
          masterBtn.className = 'crm-btn';
          masterBtn.style.display = 'block';
          masterBtn.style.textAlign = 'center';
          masterBtn.style.padding = '10px 14px';
          masterBtn.textContent = 'Liberar acesso no Painel Master';
          actions.appendChild(masterBtn);
        }
        statusBox.appendChild(actions);
        return null;
      }
      return data;
    } catch {
      showMsg('Não foi possível verificar sua sessão.', true);
      return null;
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (pollTimer) clearTimeout(pollTimer);
    btn.disabled = true;
    badge.textContent = 'Buscando...';
    showMsg('Consultando Google Maps e gerando mensagens com IA...', false);

    try {
      const res = await fetch('/api/prospect', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          estado: document.getElementById('estado').value,
          cidade: document.getElementById('cidade').value.trim(),
          segmento: document.getElementById('segmento').value,
          nicho: document.getElementById('nicho').value.trim(),
        }),
      });
      const data = await res.json();
      if (res.status === 401) { location.href = '/acesso.html'; return; }
      if (res.status === 403) { location.href = '/planos'; return; }
      if (res.status === 429 && data.canUpgrade) {
        badge.textContent = 'Limite atingido';
        statusBox.className = 'status err';
        statusBox.textContent = '';
        const p = document.createElement('p');
        p.style.margin = '0 0 12px 0';
        p.textContent = 'Você atingiu o limite total de 600 leads (60 buscas) do Plano Mensal. Faça upgrade para o Plano Anual (24.000 leads no ciclo) com 10% de desconto: de R$ 497,99 por R$ 448,19!';
        statusBox.appendChild(p);
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'btn-wa';
        upBtn.style.border = 'none';
        upBtn.style.cursor = 'pointer';
        upBtn.style.width = '100%';
        upBtn.style.padding = '10px 14px';
        upBtn.textContent = 'Fazer Upgrade para Anual com 10% OFF (R$ 448,19)';
        upBtn.addEventListener('click', async () => {
          upBtn.disabled = true;
          upBtn.textContent = 'Gerando checkout com 10% OFF...';
          const chk = await fetch('/api/billing/checkout', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ plan: 'upgrade_annual' }),
          });
          const chkData = await chk.json();
          if (chk.ok && chkData.checkoutUrl) location.href = chkData.checkoutUrl;
          else { upBtn.disabled = false; upBtn.textContent = 'Tentar novamente'; }
        });
        statusBox.appendChild(upBtn);
        btn.disabled = false;
        return;
      }
      if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
      pollJob(data.jobId, 30);
    } catch (err) {
      badge.textContent = 'Erro';
      showMsg('Erro ao iniciar a busca (' + err.message + ').', true);
      btn.disabled = false;
    }
  });

  loadSession();
})();
