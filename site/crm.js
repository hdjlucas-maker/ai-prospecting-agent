(function () {
  const STAGES = ['Novo', 'Contatado', 'Em conversa', 'Qualificado', 'Fechado', 'Desqualificado'];
  const kanbanView = document.getElementById('kanbanView');
  const tableView = document.getElementById('tableView');
  const statusBox = document.getElementById('statusBox');
  const filterSearch = document.getElementById('filterSearch');
  const filterStage = document.getElementById('filterStage');
  const btnKanban = document.getElementById('btnKanban');
  const btnTable = document.getElementById('btnTable');

  let allLeads = [];
  let view = 'kanban';

  const money = (cents) => (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  function showMsg(txt, err) {
    statusBox.className = err ? 'status err' : 'status ok';
    statusBox.textContent = txt;
  }

  function safeWa(lead) {
    const url = lead.whatsapp_url;
    if (typeof url === 'string' && /^https:\/\/wa\.me\/[0-9]{10,15}(\?text=.*)?$/.test(url)) return url;
    if (!lead.phone_e164) return null;
    return `https://wa.me/${lead.phone_e164}?text=${encodeURIComponent(lead.pitch || '')}`;
  }

  async function saveLead(leadId, patch, onDone) {
    const res = await fetch('/api/leads/' + encodeURIComponent(leadId), {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (res.status === 401) { location.href = '/acesso.html'; return; }
    if (!res.ok) throw new Error(data.error || 'erro');
    showMsg('Alterações salvas.', false);
    await loadLeads();
    if (onDone) onDone();
  }

  function cardFor(lead) {
    const el = document.createElement('div');
    el.className = 'lead';

    const h3 = document.createElement('h3');
    h3.textContent = lead.business_name;
    el.appendChild(h3);

    const meta = document.createElement('div');
    meta.className = 'lead-meta';
    meta.textContent = [lead.phone, lead.address, lead.website_url].filter(Boolean).join(' • ');
    el.appendChild(meta);

    const pitch = document.createElement('div');
    pitch.className = 'lead-msg';
    pitch.textContent = lead.pitch || '';
    el.appendChild(pitch);

    const wa = safeWa(lead);
    if (wa) {
      const link = document.createElement('a');
      link.href = wa;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'btn-wa';
      link.style.display = 'inline-block';
      link.style.marginBottom = '10px';
      link.textContent = 'WhatsApp ↗';
      el.appendChild(link);
    }

    const fieldStage = document.createElement('select');
    STAGES.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === lead.pipeline_stage) opt.selected = true;
      fieldStage.appendChild(opt);
    });

    const fieldNotes = document.createElement('textarea');
    fieldNotes.rows = 2;
    fieldNotes.placeholder = 'Notas sobre o contato';
    fieldNotes.value = lead.notes || '';

    const fieldValue = document.createElement('input');
    fieldValue.type = 'number';
    fieldValue.min = '0';
    fieldValue.step = '0.01';
    fieldValue.placeholder = 'Valor estimado (R$)';
    fieldValue.value = ((lead.estimated_value_cents || 0) / 100).toFixed(2);

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn-copy';
    save.textContent = 'Salvar';
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        await saveLead(lead.id, {
          pipelineStage: fieldStage.value,
          notes: fieldNotes.value,
          estimatedValueCents: Math.round(Number(fieldValue.value || 0) * 100),
        });
      } catch (err) {
        showMsg('Erro ao salvar (' + err.message + ').', true);
        save.disabled = false;
      }
    });

    [fieldStage, fieldNotes, fieldValue, save].forEach((n) => el.appendChild(n));
    return el;
  }

  function renderKanban(leads) {
    kanbanView.textContent = '';
    const grid = document.createElement('div');
    grid.style.display = 'grid';
    grid.style.gridTemplateColumns = 'repeat(auto-fit, minmax(240px, 1fr))';
    grid.style.gap = '14px';
    STAGES.forEach((stage) => {
      const col = document.createElement('section');
      col.className = 'card';
      const title = document.createElement('h2');
      title.style.fontSize = '14px';
      title.style.marginBottom = '12px';
      const count = leads.filter((l) => l.pipeline_stage === stage).length;
      title.textContent = stage + ' (' + count + ')';
      col.appendChild(title);
      leads.filter((l) => l.pipeline_stage === stage).forEach((lead) => col.appendChild(cardFor(lead)));
      grid.appendChild(col);
    });
    kanbanView.appendChild(grid);
  }

  function renderTable(leads) {
    tableView.textContent = '';
    if (!leads.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'Nenhum lead encontrado.';
      tableView.appendChild(empty);
      return;
    }
    const wrap = document.createElement('div');
    wrap.style.overflowX = 'auto';
    const table = document.createElement('table');
    table.style.width = '100%';
    table.style.borderCollapse = 'collapse';
    table.style.fontSize = '13px';
    const head = document.createElement('tr');
    ['Empresa', 'Telefone', 'Etapa', 'Valor estimado', 'Notas', 'WhatsApp'].forEach((label) => {
      const th = document.createElement('th');
      th.textContent = label;
      th.style.textAlign = 'left';
      th.style.padding = '10px';
      th.style.borderBottom = '1px solid #334155';
      head.appendChild(th);
    });
    table.appendChild(head);
    leads.forEach((lead) => {
      const tr = document.createElement('tr');
      [lead.business_name, lead.phone || '', lead.pipeline_stage, money(lead.estimated_value_cents), lead.notes || ''].forEach((val) => {
        const td = document.createElement('td');
        td.textContent = val;
        td.style.padding = '10px';
        td.style.borderBottom = '1px solid #1e293b';
        tr.appendChild(td);
      });
      const td = document.createElement('td');
      td.style.padding = '10px';
      const wa = safeWa(lead);
      if (wa) {
        const a = document.createElement('a');
        a.href = wa;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'btn-wa';
        a.textContent = 'Abrir ↗';
        td.appendChild(a);
      }
      tr.appendChild(td);
      table.appendChild(tr);
    });
    wrap.appendChild(table);
    tableView.appendChild(wrap);
  }

  function render() {
    const q = filterSearch.value.trim().toLowerCase();
    const stage = filterStage.value;
    const filtered = allLeads.filter((l) => {
      if (stage && l.pipeline_stage !== stage) return false;
      if (q && !(l.business_name || '').toLowerCase().includes(q) && !(l.notes || '').toLowerCase().includes(q)) return false;
      return true;
    });
    filtered.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    if (view === 'kanban') renderKanban(filtered);
    else renderTable(filtered);
    if (!filtered.length) showMsg('Nenhum lead encontrado com esses filtros.', false);
  }

  async function loadLeads() {
    const res = await fetch('/api/leads', { credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/acesso.html'; return; }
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
    kanbanView.style.display = 'block';
    tableView.style.display = 'none';
    render();
  });
  btnTable.addEventListener('click', () => {
    view = 'table';
    kanbanView.style.display = 'none';
    tableView.style.display = 'block';
    render();
  });
  filterSearch.addEventListener('input', render);
  filterStage.addEventListener('change', render);
  document.getElementById('btnLogout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    location.href = '/acesso.html';
  });

  (async () => {
    try {
      const me = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (me.status === 401) { location.href = '/acesso.html'; return; }
      const data = await me.json();
      if (data.access && !data.access.active) {
        showMsg('Sua assinatura não está ativa. Seus leads continuam visíveis, mas novas buscas estão bloqueadas.', true);
      }
      await loadLeads();
    } catch (err) {
      showMsg('Erro ao carregar o CRM (' + err.message + ').', true);
    }
  })();
})();
