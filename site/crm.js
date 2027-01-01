(function () {
  const STAGES = ['Novo', 'Contatado', 'Em conversa', 'Qualificado', 'Fechado', 'Desqualificado'];
  const kanbanView = document.getElementById('kanbanView');
  const tableView = document.getElementById('tableView');
  const statusBox = document.getElementById('statusBox');
  const filterSearch = document.getElementById('filterSearch');
  const filterStage = document.getElementById('filterStage');
  const filterSiteType = document.getElementById('filterSiteType');
  const sortOrder = document.getElementById('sortOrder');
  const btnKanban = document.getElementById('btnKanban');
  const btnTable = document.getElementById('btnTable');
  const btnExportCsv = document.getElementById('btnExportCsv');

  const kpiTotal = document.getElementById('kpiTotal');
  const kpiHot = document.getElementById('kpiHot');
  const kpiActive = document.getElementById('kpiActive');
  const kpiPipeline = document.getElementById('kpiPipeline');
  const kpiWon = document.getElementById('kpiWon');

  let allLeads = [];
  let view = 'kanban';
  let draggedLeadId = null;

  const money = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  function showMsg(txt, err) {
    statusBox.className = err ? 'status err' : 'status ok';
    statusBox.textContent = txt;
  }

  function safeWa(lead) {
    if (lead.phone_e164) {
      return 'https://wa.me/' + lead.phone_e164 + '?text=' + encodeURIComponent(lead.pitch || '');
    }
    const url = lead.whatsapp_url;
    if (typeof url === 'string' && /^https:\/\/wa\.me\/[0-9]{10,15}(\?text=.*)?$/.test(url)) return url;
    return null;
  }

  function siteLabel(lead) {
    switch (lead.site_type) {
      case 'sem-site': return { text: '🚨 Sem site', cls: 'tag tag-gap' };
      case 'so-instagram': return { text: '📱 Só Instagram', cls: 'tag tag-social' };
      case 'cardapio-digital': return { text: '🍽️ Só cardápio', cls: 'tag tag-social' };
      case 'site-gratuito': return { text: '🔧 Site básico', cls: 'tag tag-gap' };
      case 'site-proprio': return { text: '🌐 Site próprio', cls: 'tag tag-ok' };
      default: return lead.website_url ? { text: '🌐 Possui link', cls: 'tag tag-ok' } : { text: '🚨 Sem site', cls: 'tag tag-gap' };
    }
  }

  async function saveLead(leadId, patch) {
    const res = await fetch('/api/leads/' + encodeURIComponent(leadId), {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (res.status === 401) { location.href = '/acesso'; return; }
    if (!res.ok) throw new Error(data.error || 'erro');
    const idx = allLeads.findIndex((l) => l.id === leadId);
    if (idx >= 0 && data.lead) allLeads[idx] = data.lead;
    showMsg('Lead atualizado com sucesso.', false);
    render();
  }

  function filteredLeads() {
    const q = filterSearch.value.trim().toLowerCase();
    const stage = filterStage.value;
    const st = filterSiteType.value;
    const order = sortOrder.value;

    const list = allLeads.filter((l) => {
      if (stage && l.pipeline_stage !== stage) return false;
      if (st) {
        const computed = l.site_type || (l.website_url ? 'site-proprio' : 'sem-site');
        if (computed !== st) return false;
      }
      if (q) {
        const hay = [l.business_name, l.notes, l.city, l.niche, l.phone].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (order === 'score') return Number(b.score || 0) - Number(a.score || 0);
      if (order === 'value') return Number(b.estimated_value_cents || 0) - Number(a.estimated_value_cents || 0);
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });

    return list;
  }

  function updateKpis(leads) {
    kpiTotal.textContent = String(leads.length);
    kpiHot.textContent = String(leads.filter((l) => Number(l.score || 0) >= 75).length);
    kpiActive.textContent = String(leads.filter((l) => ['Contatado', 'Em conversa', 'Qualificado'].includes(l.pipeline_stage)).length);
    const openSum = leads
      .filter((l) => l.pipeline_stage !== 'Desqualificado' && l.pipeline_stage !== 'Fechado')
      .reduce((acc, l) => acc + Number(l.estimated_value_cents || 0), 0);
    const wonSum = leads
      .filter((l) => l.pipeline_stage === 'Fechado')
      .reduce((acc, l) => acc + Number(l.estimated_value_cents || 0), 0);
    kpiPipeline.textContent = money(openSum);
    kpiWon.textContent = money(wonSum);
  }

  function exportCsv(leads) {
    if (!leads.length) {
      showMsg('Não há leads filtrados para exportar.', true);
      return;
    }
    const headers = [
      'Empresa', 'Etapa', 'Score', 'Diagnóstico Digital', 'Telefone', 'Cidade', 'UF',
      'Segmento', 'Nicho', 'Nota Google', 'Avaliações', 'Valor Estimado (R$)',
      'Próximo Follow-up', 'Notas', 'Site', 'Mensagem IA',
    ];
    const esc = (v) => {
      const s = String(v ?? '');
      const safe = /^\s*[=+\-@]/.test(s) ? "'" + s : s;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    const rows = leads.map((l) => [
      l.business_name,
      l.pipeline_stage,
      l.score ?? 0,
      siteLabel(l).text,
      l.phone || '',
      l.city || '',
      l.state_code || '',
      l.segment || '',
      l.niche || '',
      l.rating ?? '',
      l.review_count ?? '',
      ((Number(l.estimated_value_cents || 0)) / 100).toFixed(2).replace('.', ','),
      l.next_followup_at || '',
      l.notes || '',
      l.website_url || '',
      l.pitch || '',
    ].map(esc).join(';'));
    const csv = '\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'crm-delta-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  btnExportCsv.addEventListener('click', () => exportCsv(filteredLeads()));

  function cardFor(lead) {
    const el = document.createElement('article');
    el.className = 'lead';
    el.draggable = true;
    el.style.cursor = 'grab';
    el.addEventListener('dragstart', () => {
      draggedLeadId = lead.id;
      el.style.opacity = '0.5';
    });
    el.addEventListener('dragend', () => {
      draggedLeadId = null;
      el.style.opacity = '1';
    });

    const top = document.createElement('div');
    top.className = 'lead-top';
    const h3 = document.createElement('h3');
    h3.textContent = lead.business_name;
    top.appendChild(h3);

    const sc = Number(lead.score || 0);
    const pill = document.createElement('span');
    pill.className = 'score-pill ' + (sc >= 75 ? 'score-hot' : (sc >= 50 ? 'score-warm' : 'score-cool'));
    pill.textContent = '🔥 ' + sc;
    top.appendChild(pill);
    el.appendChild(top);

    const tags = document.createElement('div');
    tags.className = 'tag-row';
    const sl = siteLabel(lead);
    const stTag = document.createElement('span');
    stTag.className = sl.cls;
    stTag.textContent = sl.text;
    tags.appendChild(stTag);
    if (lead.rating) {
      const rt = document.createElement('span');
      rt.className = 'tag';
      rt.textContent = '⭐ ' + lead.rating;
      tags.appendChild(rt);
    }
    if (lead.next_followup_at) {
      const today = new Date().toISOString().slice(0, 10);
      const due = document.createElement('span');
      due.className = lead.next_followup_at <= today ? 'tag tag-gap' : 'tag';
      due.textContent = '📅 ' + lead.next_followup_at;
      tags.appendChild(due);
    }
    el.appendChild(tags);

    const meta = document.createElement('div');
    meta.className = 'lead-meta';
    meta.textContent = [lead.phone, [lead.city, lead.state_code].filter(Boolean).join('/'), lead.niche].filter(Boolean).join(' • ');
    el.appendChild(meta);

    const quickRow = document.createElement('div');
    quickRow.style.display = 'flex';
    quickRow.style.gap = '6px';
    quickRow.style.marginBottom = '10px';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-copy';
    copyBtn.style.flex = '1';
    copyBtn.textContent = 'Copiar abordagem';
    copyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(lead.pitch || '');
      copyBtn.textContent = 'Copiado!';
      setTimeout(() => { copyBtn.textContent = 'Copiar abordagem'; }, 1400);
    });
    quickRow.appendChild(copyBtn);

    const wa = safeWa(lead);
    if (wa) {
      const link = document.createElement('a');
      link.href = wa;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'btn-wa';
      link.textContent = 'WhatsApp ↗';
      quickRow.appendChild(link);
    }
    el.appendChild(quickRow);

    const grid = document.createElement('div');
    grid.className = 'crm-card-grid';

    const rowTop = document.createElement('div');
    rowTop.style.display = 'grid';
    rowTop.style.gridTemplateColumns = '1.15fr 0.85fr';
    rowTop.style.gap = '6px';

    const wrapStage = document.createElement('div');
    const lblStage = document.createElement('span');
    lblStage.className = 'mini-label';
    lblStage.textContent = 'Etapa';
    const fieldStage = document.createElement('select');
    STAGES.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === lead.pipeline_stage) opt.selected = true;
      fieldStage.appendChild(opt);
    });
    wrapStage.appendChild(lblStage);
    wrapStage.appendChild(fieldStage);

    const wrapVal = document.createElement('div');
    const lblVal = document.createElement('span');
    lblVal.className = 'mini-label';
    lblVal.textContent = 'Valor (R$)';
    const fieldValue = document.createElement('input');
    fieldValue.type = 'number';
    fieldValue.min = '0';
    fieldValue.step = '0.01';
    fieldValue.placeholder = '0,00';
    fieldValue.value = ((lead.estimated_value_cents || 0) / 100).toFixed(2);
    wrapVal.appendChild(lblVal);
    wrapVal.appendChild(fieldValue);

    rowTop.appendChild(wrapStage);
    rowTop.appendChild(wrapVal);

    const wrapFollow = document.createElement('div');
    const lblFollow = document.createElement('span');
    lblFollow.className = 'mini-label';
    lblFollow.textContent = 'Próximo Follow-up';
    const fieldFollow = document.createElement('input');
    fieldFollow.type = 'date';
    fieldFollow.value = (lead.next_followup_at || '').slice(0, 10);
    wrapFollow.appendChild(lblFollow);
    wrapFollow.appendChild(fieldFollow);

    const fieldNotes = document.createElement('textarea');
    fieldNotes.rows = 2;
    fieldNotes.placeholder = 'Notas da negociação...';
    fieldNotes.value = lead.notes || '';

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn-copy';
    save.textContent = 'Salvar alterações';
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        await saveLead(lead.id, {
          pipelineStage: fieldStage.value,
          notes: fieldNotes.value,
          estimatedValueCents: Math.round(Number(fieldValue.value || 0) * 100),
          nextFollowupAt: fieldFollow.value || null,
        });
      } catch (err) {
        showMsg('Erro ao salvar (' + err.message + ').', true);
        save.disabled = false;
      }
    });

    [rowTop, wrapFollow, fieldNotes, save].forEach((n) => grid.appendChild(n));
    el.appendChild(grid);
    return el;
  }

  function renderKanban(leads) {
    kanbanView.textContent = '';
    const board = document.createElement('div');
    board.className = 'kanban-board';
    STAGES.forEach((stage) => {
      const col = document.createElement('section');
      col.className = 'kanban-col';
      col.addEventListener('dragover', (e) => {
        e.preventDefault();
        col.classList.add('drop-target');
      });
      col.addEventListener('dragleave', () => col.classList.remove('drop-target'));
      col.addEventListener('drop', async (e) => {
        e.preventDefault();
        col.classList.remove('drop-target');
        if (!draggedLeadId) return;
        const target = allLeads.find((l) => l.id === draggedLeadId);
        if (!target || target.pipeline_stage === stage) return;
        try {
          await saveLead(draggedLeadId, { pipelineStage: stage });
        } catch (err) {
          showMsg('Erro ao mover card (' + err.message + ').', true);
        }
      });

      const stageLeads = leads.filter((l) => l.pipeline_stage === stage);
      const stageSum = stageLeads.reduce((acc, l) => acc + Number(l.estimated_value_cents || 0), 0);

      const head = document.createElement('div');
      head.className = 'kanban-col-head';
      const title = document.createElement('h2');
      title.textContent = stage + ' (' + stageLeads.length + ')';
      const sumEl = document.createElement('small');
      sumEl.textContent = stageSum > 0 ? money(stageSum) : '';
      head.appendChild(title);
      head.appendChild(sumEl);
      col.appendChild(head);

      stageLeads.forEach((lead) => col.appendChild(cardFor(lead)));
      board.appendChild(col);
    });
    kanbanView.appendChild(board);
  }

  function renderTable(leads) {
    tableView.textContent = '';
    if (!leads.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'Nenhum lead encontrado com esses filtros.';
      tableView.appendChild(empty);
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'card';
    wrap.style.overflowX = 'auto';
    wrap.style.padding = '10px';

    const table = document.createElement('table');
    table.className = 'crm-table';
    const head = document.createElement('tr');
    ['Empresa', 'Score', 'Presença Digital', 'Telefone', 'Cidade / Nicho', 'Etapa', 'Follow-up', 'Valor', 'Notas', 'Ação'].forEach((label) => {
      const th = document.createElement('th');
      th.textContent = label;
      head.appendChild(th);
    });
    table.appendChild(head);

    leads.forEach((lead) => {
      const tr = document.createElement('tr');

      const tdName = document.createElement('td');
      tdName.style.fontWeight = '700';
      tdName.textContent = lead.business_name;
      tr.appendChild(tdName);

      const tdScore = document.createElement('td');
      const sc = Number(lead.score || 0);
      const sp = document.createElement('span');
      sp.className = 'score-pill ' + (sc >= 75 ? 'score-hot' : (sc >= 50 ? 'score-warm' : 'score-cool'));
      sp.textContent = String(sc);
      tdScore.appendChild(sp);
      tr.appendChild(tdScore);

      const tdGap = document.createElement('td');
      const sl = siteLabel(lead);
      const tg = document.createElement('span');
      tg.className = sl.cls;
      tg.textContent = sl.text;
      tdGap.appendChild(tg);
      tr.appendChild(tdGap);

      const tdPhone = document.createElement('td');
      tdPhone.textContent = lead.phone || '';
      tr.appendChild(tdPhone);

      const tdLoc = document.createElement('td');
      tdLoc.textContent = [[lead.city, lead.state_code].filter(Boolean).join('/'), lead.niche].filter(Boolean).join(' • ');
      tr.appendChild(tdLoc);

      const tdStage = document.createElement('td');
      const sel = document.createElement('select');
      sel.style.padding = '6px 8px';
      sel.style.fontSize = '12px';
      STAGES.forEach((s) => {
        const opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s;
        if (s === lead.pipeline_stage) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', () => saveLead(lead.id, { pipelineStage: sel.value }));
      tdStage.appendChild(sel);
      tr.appendChild(tdStage);

      const tdFollow = document.createElement('td');
      tdFollow.textContent = lead.next_followup_at || '—';
      tr.appendChild(tdFollow);

      const tdVal = document.createElement('td');
      tdVal.textContent = money(lead.estimated_value_cents);
      tr.appendChild(tdVal);

      const tdNotes = document.createElement('td');
      tdNotes.textContent = lead.notes || '';
      tr.appendChild(tdNotes);

      const tdAct = document.createElement('td');
      tdAct.style.display = 'flex';
      tdAct.style.gap = '6px';
      const cp = document.createElement('button');
      cp.type = 'button';
      cp.className = 'btn-copy';
      cp.textContent = 'Copiar';
      cp.addEventListener('click', () => {
        navigator.clipboard.writeText(lead.pitch || '');
        cp.textContent = '✓';
        setTimeout(() => { cp.textContent = 'Copiar'; }, 1200);
      });
      tdAct.appendChild(cp);

      const wa = safeWa(lead);
      if (wa) {
        const a = document.createElement('a');
        a.href = wa;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'btn-wa';
        a.textContent = 'WhatsApp ↗';
        tdAct.appendChild(a);
      }
      tdAct.appendChild(tdAct.lastChild);
      tr.appendChild(tdAct);

      table.appendChild(tr);
    });

    wrap.appendChild(table);
    tableView.appendChild(wrap);
  }

  function render() {
    const filtered = filteredLeads();
    updateKpis(filtered);
    if (view === 'kanban') renderKanban(filtered);
    else renderTable(filtered);
  }

  async function loadLeads() {
    const res = await fetch('/api/leads?sort=score', { credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/acesso'; return; }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'erro');
    allLeads = data.leads || [];
    render();
  }

  STAGES.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = s;
    filterStage.appendChild(opt);
  });

  btnKanban.addEventListener('click', () => {
    view = 'kanban';
    btnKanban.classList.add('active');
    btnTable.classList.remove('active');
    kanbanView.style.display = 'block';
    tableView.style.display = 'none';
    render();
  });

  btnTable.addEventListener('click', () => {
    view = 'table';
    btnTable.classList.add('active');
    btnKanban.classList.remove('active');
    kanbanView.style.display = 'none';
    tableView.style.display = 'block';
    render();
  });

  [filterSearch, filterStage, filterSiteType, sortOrder].forEach((el) => {
    el.addEventListener('input', render);
    el.addEventListener('change', render);
  });

  document.getElementById('btnLogout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    location.href = '/acesso';
  });

  (async () => {
    try {
      const me = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (me.status === 401) { location.href = '/acesso'; return; }
      const data = await me.json();
      if (data.access && !data.access.active && !data.isMaster) {
        showMsg('Sua assinatura não está ativa. Seus leads continuam visíveis, mas novas buscas estão bloqueadas.', true);
      }
      await loadLeads();
    } catch (err) {
      showMsg('Erro ao carregar o CRM (' + err.message + ').', true);
    }
  })();
})();
