(function () {
  const NICHE_SUGGESTIONS = {
    'Saúde': ['Fisioterapia', 'Clínica Odontológica', 'Dermatologia', 'Psicologia', 'Estética Avançada'],
    'Alimentação': ['Hamburgueria', 'Pizzaria', 'Restaurante Japonês', 'Padaria', 'Açaí e Sorveteria'],
    'Beleza': ['Salão de Beleza', 'Barbearia', 'Clínica de Estética', 'Studio de Cílios', 'Esmalteria'],
    'Serviços': ['Oficina Mecânica', 'Lava Jato', 'Dedetizadora', 'Ar Condicionado', 'Energia Solar'],
    'Comércio': ['Loja de Móveis', 'Ótica', 'Autopeças', 'Material de Construção', 'Loja de Roupas'],
    'Construção': ['Imobiliária', 'Construtora', 'Escritório de Arquitetura', 'Marmoraria', 'Vidraçaria'],
    'Consultoria': ['Escritório de Advocacia', 'Contabilidade', 'Corretora de Seguros', 'Engenharia', 'RH'],
    'Educação': ['Escola de Idiomas', 'Autoescola', 'Curso Profissionalizante', 'Reforço Escolar'],
    'Fitness': ['Academia', 'Studio de Pilates', 'Crossfit', 'Escola de Natação', 'Artes Marciais'],
    'Pet': ['Clínica Veterinária', 'Pet Shop', 'Banho e Tosa', 'Hotel para Cães'],
    'Indústria': ['Transportadora', 'Distribuidora', 'Metalúrgica', 'Gráfica', 'Embalagens'],
    'Outros': ['Hotel e Pousada', 'Buffet e Eventos', 'Fotografia', 'Agência de Viagens'],
  };

  const form = document.getElementById('prospectForm');
  const btn = document.getElementById('btnSubmit');
  const statusBox = document.getElementById('statusBox');
  const leadsList = document.getElementById('leadsList');
  const badge = document.getElementById('counterBadge');
  const estadoEl = document.getElementById('estado');
  const segmentoEl = document.getElementById('segmento');
  const nichoEl = document.getElementById('nicho');
  const ofertaEl = document.getElementById('oferta');
  const nicheChips = document.getElementById('nicheChips');
  const qtyRange = document.getElementById('quantidade');
  const qtyValueLabel = document.getElementById('qtyValueLabel');
  const remainingLabel = document.getElementById('remainingLabel');
  const presetBtns = Array.from(document.querySelectorAll('.preset-btn'));
  const quotaPill = document.getElementById('quotaPill');
  const quotaFill = document.getElementById('quotaFill');
  const quotaLabel = document.getElementById('quotaLabel');
  const resultsToolbar = document.getElementById('resultsToolbar');
  const btnExportSearchCsv = document.getElementById('btnExportSearchCsv');
  const filterBtns = Array.from(document.querySelectorAll('[data-filter]'));

  let pollTimer = null;
  let currentLeads = [];
  let activeFilter = 'all';
  let currentMaxPerSearch = 50;

  const savedOffer = localStorage.getItem('delta:oferta');
  if (savedOffer) ofertaEl.value = savedOffer;
  const savedUf = localStorage.getItem('delta:uf');
  if (savedUf && Array.from(estadoEl.options).some((o) => o.value === savedUf)) {
    estadoEl.value = savedUf;
  }

  ofertaEl.addEventListener('input', () => {
    localStorage.setItem('delta:oferta', ofertaEl.value.trim());
  });
  estadoEl.addEventListener('change', () => {
    localStorage.setItem('delta:uf', estadoEl.value);
  });

  function renderChips() {
    nicheChips.textContent = '';
    const list = NICHE_SUGGESTIONS[segmentoEl.value] || NICHE_SUGGESTIONS['Outros'];
    list.forEach((item) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = item;
      chip.addEventListener('click', () => {
        nichoEl.value = item;
        nichoEl.focus();
      });
      nicheChips.appendChild(chip);
    });
  }
  segmentoEl.addEventListener('change', renderChips);
  renderChips();

  function syncQtyUi(val) {
    const capped = Math.max(1, Math.min(Number(val) || 10, Math.max(1, currentMaxPerSearch)));
    qtyRange.value = String(capped);
    qtyValueLabel.textContent = capped + (capped === 1 ? ' lead' : ' leads');
    btn.textContent = 'Buscar ' + capped + (capped === 1 ? ' Lead' : ' Leads') + ' & Gerar Mensagens';
    presetBtns.forEach((b) => {
      const p = Number(b.dataset.qty);
      b.disabled = currentMaxPerSearch > 0 && p > currentMaxPerSearch;
      b.classList.toggle('active', p === capped);
    });
  }

  qtyRange.addEventListener('input', () => syncQtyUi(qtyRange.value));
  presetBtns.forEach((b) => {
    b.addEventListener('click', () => syncQtyUi(b.dataset.qty));
  });

  function updateQuotaDisplay(quota) {
    if (!quota) return;
    quotaPill.style.display = 'flex';
    const isMasterPlan = quota.plan === 'master';
    const remaining = Number(quota.leadsRemaining ?? Math.max(0, quota.leadsLimit - quota.leadsUsed));
    currentMaxPerSearch = Math.min(50, Math.max(0, remaining));

    if (isMasterPlan) {
      quotaFill.style.width = '100%';
      quotaFill.className = 'quota-fill';
      quotaLabel.textContent = 'Conta Master • Ilimitado (' + quota.leadsUsed + ' gerados)';
      remainingLabel.textContent = 'Acesso Master ativo';
      currentMaxPerSearch = 50;
    } else {
      const pct = quota.leadsLimit > 0 ? Math.max(0, Math.min(100, Math.round((remaining / quota.leadsLimit) * 100))) : 0;
      quotaFill.style.width = pct + '%';
      quotaFill.className = 'quota-fill' + (pct <= 10 ? ' crit' : (pct <= 25 ? ' warn' : ''));
      quotaLabel.textContent = remaining.toLocaleString('pt-BR') + ' / ' + quota.leadsLimit.toLocaleString('pt-BR') + ' leads livres';
      remainingLabel.textContent = 'Restam ' + remaining.toLocaleString('pt-BR') + ' no ciclo';
    }

    qtyRange.max = String(Math.max(1, currentMaxPerSearch || 1));
    if (currentMaxPerSearch > 0 && Number(qtyRange.value) > currentMaxPerSearch) {
      syncQtyUi(currentMaxPerSearch);
    } else {
      syncQtyUi(qtyRange.value);
    }
  }

  function showMsg(txt, isErr) {
    statusBox.className = isErr ? 'status err' : 'status ok';
    statusBox.textContent = txt;
  }

  function safeWhatsAppUrl(url, pitch, phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length >= 10) {
      return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(pitch || '');
    }
    if (typeof url === 'string' && /^https:\/\/wa\.me\/[0-9]{10,15}(\?text=.*)?$/.test(url)) return url;
    return null;
  }

  function siteBadgeInfo(lead) {
    const t = lead.site_type;
    if (t === 'sem-site' || (!t && !lead.website_url)) return { label: '🚨 Sem site', cls: 'tag tag-gap' };
    if (t === 'so-instagram') return { label: '📱 Só Instagram / Bio', cls: 'tag tag-social' };
    if (t === 'cardapio-digital') return { label: '🍽️ Só cardápio digital', cls: 'tag tag-social' };
    if (t === 'site-gratuito') return { label: '🔧 Site básico / gratuito', cls: 'tag tag-gap' };
    return { label: '🌐 Possui site próprio', cls: 'tag tag-ok' };
  }

  function filteredLeads() {
    return currentLeads.filter((l) => {
      if (activeFilter === 'gap') {
        return !l.site_type || l.site_type !== 'site-proprio';
      }
      if (activeFilter === 'top') {
        return Number(l.rating || 0) >= 4.5;
      }
      return true;
    });
  }

  function exportCsv(leads) {
    if (!leads.length) return;
    const headers = [
      'Empresa', 'Score', 'Diagnóstico Digital', 'Telefone', 'Avaliação Google',
      'Total Avaliações', 'Cidade', 'UF', 'Segmento', 'Nicho', 'Endereço',
      'Site / Link', 'Etapa CRM', 'Mensagem de Abordagem',
    ];
    const esc = (v) => {
      const s = String(v ?? '');
      const safe = /^\s*[=+\-@]/.test(s) ? "'" + s : s;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    const rows = leads.map((l) => [
      l.business_name,
      l.score ?? '',
      l.digital_gap || siteBadgeInfo(l).label,
      l.phone || '',
      l.rating ?? '',
      l.review_count ?? '',
      l.city || '',
      l.state_code || '',
      l.segment || '',
      l.niche || '',
      l.address || '',
      l.website_url || '',
      l.pipeline_stage || 'Novo',
      l.pitch || '',
    ].map(esc).join(';'));
    const csv = '\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'leads-delta-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  btnExportSearchCsv.addEventListener('click', () => exportCsv(filteredLeads()));

  filterBtns.forEach((fb) => {
    fb.addEventListener('click', () => {
      activeFilter = fb.dataset.filter;
      filterBtns.forEach((b) => b.classList.toggle('active', b === fb));
      renderCards();
    });
  });

  function addCard(lead, i) {
    const nome = lead.business_name || 'Empresa';
    const tel = lead.phone || '';
    const score = Number(lead.score ?? 0);

    const el = document.createElement('article');
    el.className = 'lead';

    const top = document.createElement('div');
    top.className = 'lead-top';
    const h3 = document.createElement('h3');
    h3.textContent = '#' + (i + 1) + ' ' + nome;
    top.appendChild(h3);

    const scoreEl = document.createElement('span');
    scoreEl.className = 'score-pill ' + (score >= 75 ? 'score-hot' : (score >= 50 ? 'score-warm' : 'score-cool'));
    scoreEl.textContent = (score >= 75 ? '🔥 ' : '⚡ ') + 'Score ' + score;
    top.appendChild(scoreEl);
    el.appendChild(top);

    const tags = document.createElement('div');
    tags.className = 'tag-row';
    const sb = siteBadgeInfo(lead);
    const gapTag = document.createElement('span');
    gapTag.className = sb.cls;
    gapTag.textContent = sb.label;
    tags.appendChild(gapTag);

    if (lead.rating) {
      const rTag = document.createElement('span');
      rTag.className = 'tag';
      rTag.textContent = '⭐ ' + lead.rating + (lead.review_count ? ' (' + lead.review_count + ')' : '');
      tags.appendChild(rTag);
    }

    const mapsQuery = encodeURIComponent([nome, lead.address || lead.city || ''].filter(Boolean).join(' '));
    const mapsLink = document.createElement('a');
    mapsLink.className = 'tag';
    mapsLink.href = 'https://www.google.com/maps/search/?api=1&query=' + mapsQuery;
    mapsLink.target = '_blank';
    mapsLink.rel = 'noopener noreferrer';
    mapsLink.textContent = '📍 Ver no Maps ↗';
    tags.appendChild(mapsLink);

    if (lead.website_url && /^https?:\/\//i.test(lead.website_url)) {
      const siteLink = document.createElement('a');
      siteLink.className = 'tag';
      siteLink.href = lead.website_url;
      siteLink.target = '_blank';
      siteLink.rel = 'noopener noreferrer';
      siteLink.textContent = '🔗 Abrir link atual ↗';
      tags.appendChild(siteLink);
    }
    el.appendChild(tags);

    const meta = document.createElement('div');
    meta.className = 'lead-meta';
    meta.textContent = [tel, lead.address, [lead.city, lead.state_code].filter(Boolean).join('/')].filter(Boolean).join(' • ');
    el.appendChild(meta);

    const msgBox = document.createElement('textarea');
    msgBox.className = 'lead-msg';
    msgBox.rows = 5;
    msgBox.value = lead.pitch || '';
    el.appendChild(msgBox);

    const actions = document.createElement('div');
    actions.className = 'lead-actions';

    if (lead.id) {
      const stageBtn = document.createElement('button');
      stageBtn.type = 'button';
      stageBtn.className = 'btn-copy';
      stageBtn.textContent = lead.pipeline_stage === 'Contatado' ? '✓ Já contatado' : 'Marcar Contatado';
      stageBtn.addEventListener('click', async () => {
        stageBtn.disabled = true;
        const r = await fetch('/api/leads/' + encodeURIComponent(lead.id), {
          method: 'PATCH',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pipelineStage: 'Contatado' }),
        });
        if (r.ok) {
          lead.pipeline_stage = 'Contatado';
          stageBtn.textContent = '✓ No CRM: Contatado';
        } else {
          stageBtn.disabled = false;
        }
      });
      actions.appendChild(stageBtn);
    }

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-copy';
    copyBtn.textContent = 'Copiar mensagem';
    copyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(msgBox.value);
      copyBtn.textContent = 'Copiado!';
      setTimeout(() => { copyBtn.textContent = 'Copiar mensagem'; }, 1500);
    });
    actions.appendChild(copyBtn);

    const waLink = document.createElement('a');
    const initialWa = safeWhatsAppUrl(lead.whatsapp_url, msgBox.value, lead.phone_e164 || lead.phone);
    if (initialWa) {
      waLink.href = initialWa;
      waLink.target = '_blank';
      waLink.rel = 'noopener noreferrer';
      waLink.className = 'btn-wa';
      waLink.textContent = 'Chamar no WhatsApp ↗';
      msgBox.addEventListener('input', () => {
        lead.pitch = msgBox.value;
        const nextUrl = safeWhatsAppUrl(null, msgBox.value, lead.phone_e164 || lead.phone);
        if (nextUrl) waLink.href = nextUrl;
      });
      actions.appendChild(waLink);
    }

    el.appendChild(actions);
    leadsList.appendChild(el);
  }

  function renderCards() {
    leadsList.textContent = '';
    const visible = filteredLeads();
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = currentLeads.length
        ? 'Nenhum lead corresponde a este filtro rápido.'
        : 'Nenhum lead encontrado para esta busca.';
      leadsList.appendChild(empty);
      return;
    }
    visible.forEach(addCard);
  }

  function renderStatus(status) {
    if (status.quota) updateQuotaDisplay(status.quota);
    currentLeads = status.leads || [];
    if (!currentLeads.length) {
      resultsToolbar.style.display = 'none';
      if (status.job.state === 'completed') {
        badge.textContent = '0 leads';
        renderCards();
      } else {
        badge.textContent = 'Extraindo...';
      }
      return;
    }
    resultsToolbar.style.display = 'flex';
    badge.textContent = currentLeads.length + (currentLeads.length === 1 ? ' lead salvo no CRM' : ' leads salvos no CRM');
    renderCards();
  }

  async function pollJob(jobId, attemptsLeft) {
    try {
      const res = await fetch('/api/prospect/' + encodeURIComponent(jobId), { credentials: 'same-origin' });
      if (res.status === 401) { location.href = '/acesso'; return; }
      const status = await res.json();
      if (!res.ok) throw new Error(status.error || 'erro');
      renderStatus(status);

      if (status.job.state === 'completed') {
        btn.disabled = false;
        showMsg(
          'Concluído! ' + status.leads.length + ' leads qualificados e salvos no seu CRM. Saldo restante no ciclo: ' +
          (status.quota.plan === 'master' ? 'Ilimitado' : status.quota.leadsRemaining + ' leads') + '.',
          false
        );
        return;
      }
      if (status.job.state === 'failed') {
        btn.disabled = false;
        badge.textContent = 'Falhou';
        showMsg('A busca falhou e não descontou seus leads. Tente novamente em instantes.', true);
        return;
      }
      if (attemptsLeft <= 0) {
        btn.disabled = false;
        showMsg('A busca maior continua processando em segundo plano e os leads aparecerão no seu CRM em instantes.', false);
        return;
      }
      pollTimer = setTimeout(() => pollJob(jobId, attemptsLeft - 1), 2500);
    } catch (err) {
      btn.disabled = false;
      showMsg('Erro ao acompanhar a busca (' + err.message + ').', true);
    }
  }

  function showUpgradePrompt() {
    badge.textContent = 'Limite atingido';
    statusBox.className = 'status err';
    statusBox.textContent = '';
    const p = document.createElement('p');
    p.style.margin = '0 0 12px 0';
    p.textContent = 'Você atingiu os 600 leads do seu ciclo Mensal! Desbloqueie agora 24.000 leads no Plano Anual com 10% de desconto imediato (de R$ 497,99 por R$ 448,19):';
    statusBox.appendChild(p);
    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'btn-wa';
    upBtn.style.width = '100%';
    upBtn.style.justifyContent = 'center';
    upBtn.style.padding = '11px 14px';
    upBtn.textContent = 'Fazer Upgrade Anual com 10% OFF (R$ 448,19) ↗';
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

      if ((!data.access || !data.access.active) && !data.isMaster) {
        btn.disabled = true;
        form.style.display = 'none';
        statusBox.className = 'status err';
        statusBox.textContent = '';
        const p = document.createElement('p');
        p.style.margin = '0 0 12px 0';
        p.textContent = 'Sua assinatura não está ativa. Ative seu plano para liberar a máquina de prospecção.';
        statusBox.appendChild(p);
        const link = document.createElement('a');
        link.href = '/planos';
        link.className = 'btn-wa';
        link.style.display = 'flex';
        link.style.justifyContent = 'center';
        link.style.padding = '11px 14px';
        link.textContent = 'Ver planos e liberar acesso';
        statusBox.appendChild(link);
        return null;
      }

      const qRes = await fetch('/api/quota', { credentials: 'same-origin' });
      if (qRes.ok) {
        const qData = await qRes.json();
        updateQuotaDisplay(qData.quota);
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
    const requestedQty = Number(qtyRange.value) || 10;
    btn.disabled = true;
    badge.textContent = 'Buscando ' + requestedQty + ' leads...';
    showMsg('Varrendo Google Maps e escrevendo abordagens com IA para ' + requestedQty + ' empresas...', false);
    try {
      const res = await fetch('/api/prospect', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          estado: estadoEl.value,
          cidade: document.getElementById('cidade').value.trim(),
          segmento: segmentoEl.value,
          nicho: nichoEl.value.trim(),
          quantidade: requestedQty,
          oferta: ofertaEl.value.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.status === 401) { location.href = '/acesso'; return; }
      if (res.status === 403) { location.href = '/planos'; return; }
      if (res.status === 429 && data.error === 'cycle_quota_exceeded') {
        if (data.quota) updateQuotaDisplay(data.quota);
        if (data.canUpgrade) showUpgradePrompt();
        else showMsg('Você atingiu o limite de leads do seu ciclo atual.', true);
        btn.disabled = false;
        return;
      }
      if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
      pollJob(data.jobId, 60);
    } catch (err) {
      badge.textContent = 'Erro';
      showMsg('Erro ao iniciar a busca (' + err.message + ').', true);
      btn.disabled = false;
    }
  });

  syncQtyUi(10);
  loadSession();
})();
