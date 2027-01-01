(function () {
  const statusBox = document.getElementById('statusBox');
  const summary = document.getElementById('summary');
  const usersList = document.getElementById('usersList');

  function showMsg(txt, err) {
    statusBox.className = err ? 'status err' : 'status ok';
    statusBox.textContent = txt;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('pt-BR');
  }

  async function call(path, body) {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (res.status === 401) { location.href = '/acesso'; throw new Error('sessão expirada'); }
    if (res.status === 403) throw new Error('acesso restrito');
    if (!res.ok) throw new Error(data.error || 'erro');
    return data;
  }

  function rowFor(user) {
    const tr = document.createElement('tr');
    [user.email, user.name, user.plan || '—', user.accessState, formatDate(user.expiresAt)].forEach((val) => {
      const td = document.createElement('td');
      td.textContent = String(val);
      td.style.padding = '10px';
      td.style.borderBottom = '1px solid #1e293b';
      tr.appendChild(td);
    });
    const actions = document.createElement('td');
    actions.style.padding = '10px';
    actions.style.display = 'flex';
    actions.style.gap = '6px';
    actions.style.flexWrap = 'wrap';

    const courtesy = document.createElement('button');
    courtesy.type = 'button';
    courtesy.className = 'btn-copy';
    courtesy.textContent = 'Cortesia 7 dias';
    courtesy.addEventListener('click', async () => {
      courtesy.disabled = true;
      try {
        await call('/api/master/courtesy', { tenantId: user.tenantId });
        showMsg('Cortesia concedida a ' + user.email + '.', false);
        await load();
      } catch (err) {
        showMsg('Erro: ' + err.message, true);
        courtesy.disabled = false;
      }
    });
    actions.appendChild(courtesy);

    const extend = document.createElement('button');
    extend.type = 'button';
    extend.className = 'btn-copy';
    extend.textContent = 'Ativar 30 dias';
    extend.addEventListener('click', async () => {
      extend.disabled = true;
      try {
        await call('/api/master/access', { tenantId: user.tenantId, action: 'activate', plan: 'monthly', days: 30 });
        showMsg('Acesso ativado para ' + user.email + '.', false);
        await load();
      } catch (err) {
        showMsg('Erro: ' + err.message, true);
        extend.disabled = false;
      }
    });
    actions.appendChild(extend);

    const annualBtn = document.createElement('button');
    annualBtn.type = 'button';
    annualBtn.className = 'btn-copy';
    annualBtn.style.borderColor = '#10b981';
    annualBtn.textContent = 'Ativar Anual (365d)';
    annualBtn.addEventListener('click', async () => {
      annualBtn.disabled = true;
      try {
        await call('/api/master/access', { tenantId: user.tenantId, action: 'activate', plan: 'annual', days: 365 });
        showMsg('Plano anual (365 dias) ativado para ' + user.email + '.', false);
        await load();
      } catch (err) {
        showMsg('Erro: ' + err.message, true);
        annualBtn.disabled = false;
      }
    });
    actions.appendChild(annualBtn);

    const revoke = document.createElement('button');
    revoke.type = 'button';
    revoke.className = 'btn-copy';
    revoke.textContent = 'Revogar';
    revoke.addEventListener('click', async () => {
      revoke.disabled = true;
      try {
        await call('/api/master/access', { tenantId: user.tenantId, action: 'revoke' });
        showMsg('Acesso revogado para ' + user.email + '.', false);
        await load();
      } catch (err) {
        showMsg('Erro: ' + err.message, true);
        revoke.disabled = false;
      }
    });
    actions.appendChild(revoke);

    tr.appendChild(actions);
    return tr;
  }

  async function load() {
    const data = await call('/api/master/users');
    summary.textContent = 'Total: ' + data.summary.total + ' · Ativos: ' + data.summary.active + ' · Sem acesso ativo: ' + data.summary.expired;
    usersList.textContent = '';
    const table = document.createElement('table');
    table.style.width = '100%';
    table.style.borderCollapse = 'collapse';
    table.style.fontSize = '13px';
    const head = document.createElement('tr');
    ['E-mail', 'Nome', 'Plano', 'Acesso', 'Vencimento', 'Ações'].forEach((label) => {
      const th = document.createElement('th');
      th.textContent = label;
      th.style.textAlign = 'left';
      th.style.padding = '10px';
      th.style.borderBottom = '1px solid #334155';
      head.appendChild(th);
    });
    table.appendChild(head);
    data.users.forEach((u) => table.appendChild(rowFor(u)));
    usersList.appendChild(table);
  }

  document.getElementById('btnLogout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    location.href = '/acesso';
  });

  (async () => {
    try {
      await load();
    } catch (err) {
      showMsg('Acesso ao Painel Master negado (' + err.message + ').', true);
    }
  })();
})();
