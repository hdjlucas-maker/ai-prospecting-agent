import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { calculateLeadScore, detectSiteType } from '../src/lead-intel.js';
import { createTestDb } from './helpers/d1.js';
import { activateAccess, createEnv, login, ORIGIN } from './helpers/session.js';

const CALLBACK_HEADERS = { 'content-type': 'application/json', 'x-delta-callback-secret': 'segredo-callback-teste' };

test('lead-intel classifica presença digital e calcula score de oportunidade', () => {
  assert.equal(detectSiteType({ websiteUrl: '' }), 'sem-site');
  assert.equal(detectSiteType({ websiteUrl: 'https://www.instagram.com/clinica' }), 'so-instagram');
  assert.equal(detectSiteType({ websiteUrl: 'https://sites.google.com/view/dra' }), 'site-gratuito');
  assert.equal(detectSiteType({ websiteUrl: 'https://clinicaexemplo.com.br' }), 'site-proprio');

  const hot = calculateLeadScore({
    siteType: 'sem-site',
    rating: 4.8,
    reviewCount: 120,
    phoneE164: '5521983532353',
    address: 'Rua Fonseca, 100 - Bangu',
  });
  assert.equal(hot, 100);
});

test('mediador de leads permite buscar 25 leads, ordena por score, filtra no CRM e trava nos 600 leads com upgrade 10% OFF', async (t) => {
  const { d1 } = createTestDb();
  const env = createEnv(d1);
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/webhook/prospect')) {
      calls.push(JSON.parse(init.body));
      return Response.json({ ok: true });
    }
    return original(input, init);
  };
  t.after(() => { globalThis.fetch = original; });

  const session = await login(worker, env);
  const me = await (await worker.fetch(new Request(`${ORIGIN}/api/auth/me`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  await activateAccess(d1, me.tenant.id);

  const initialQuota = await (await worker.fetch(new Request(`${ORIGIN}/api/quota`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(initialQuota.quota.leadsRemaining, 600);

  const created = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      cookie: `delta_session=${session}`,
      'idempotency-key': 'job-25-leads',
    },
    body: JSON.stringify({
      estado: 'RJ',
      cidade: 'Bangu',
      segmento: 'Saúde',
      nicho: 'Fisioterapia',
      quantidade: 25,
      oferta: 'Criação de Sites e Tráfego Pago',
    }),
  }), env)).json();

  assert.equal(calls[0].quantidade, 25);
  assert.equal(calls[0].oferta, 'Criação de Sites e Tráfego Pago');

  const callbackLeads = Array.from({ length: 30 }, (_, i) => ({
    businessName: `Clínica ${i + 1}`,
    phone: `(21) 98888-${String(1000 + i).slice(-4)}`,
    address: 'Bangu, Rio de Janeiro',
    websiteUrl: i === 5 ? '' : 'https://clinica.com.br',
    rating: i === 5 ? 4.9 : 3.8,
    reviewCount: i === 5 ? 90 : 2,
    pitch: 'Olá, podemos conversar?',
  }));

  const cbRes = await worker.fetch(new Request(`${ORIGIN}/api/internal/n8n/callback`, {
    method: 'POST',
    headers: CALLBACK_HEADERS,
    body: JSON.stringify({ jobId: created.jobId, leads: callbackLeads }),
  }), env);
  assert.equal(cbRes.status, 200);

  const status = await (await worker.fetch(new Request(`${ORIGIN}/api/prospect/${created.jobId}`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(status.leads.length, 25);
  assert.equal(status.leads[0].business_name, 'Clínica 6');
  assert.equal(status.leads[0].site_type, 'sem-site');
  assert.equal(status.leads[0].score, 100);
  assert.equal(status.quota.leadsRemaining, 575);

  const crmHot = await (await worker.fetch(new Request(`${ORIGIN}/api/leads?siteType=sem-site&sort=score`, {
    headers: { cookie: `delta_session=${session}` },
  }), env)).json();
  assert.equal(crmHot.leads.length, 1);
  assert.equal(crmHot.leads[0].business_name, 'Clínica 6');

  const patchFollow = await worker.fetch(new Request(`${ORIGIN}/api/leads/${crmHot.leads[0].id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: `delta_session=${session}` },
    body: JSON.stringify({ nextFollowupAt: '2026-12-31' }),
  }), env);
  assert.equal(patchFollow.status, 200);

  // Consome os 575 leads restantes do plano mensal (11 buscas de 50 + 1 de 25)
  const batches = [...Array(11).fill(50), 25];
  for (const [idx, qty] of batches.entries()) {
    const r = await worker.fetch(new Request(`${ORIGIN}/api/prospect`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        cookie: `delta_session=${session}`,
        'idempotency-key': `chave-fill-${idx}`,
      },
      body: JSON.stringify({ estado: 'RJ', cidade: 'Bangu', segmento: 'Saúde', nicho: 'Odonto', quantidade: qty }),
    }), env);
    assert.equal(r.status, 202);
  }

  const exceeded = await worker.fetch(new Request(`${ORIGIN}/api/prospect`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      cookie: `delta_session=${session}`,
      'idempotency-key': 'estouro-cota',
    },
    body: JSON.stringify({ estado: 'RJ', cidade: 'Bangu', segmento: 'Saúde', nicho: 'Odonto', quantidade: 10 }),
  }), env);
  assert.equal(exceeded.status, 429);
  const body = await exceeded.json();
  assert.equal(body.error, 'cycle_quota_exceeded');
  assert.equal(body.canUpgrade, true);
  assert.equal(body.upgradePlan, 'upgrade_annual');
  assert.equal(body.upgradeAmountCents, 44819);
  assert.equal(body.quota.leadsRemaining, 0);
});
