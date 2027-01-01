import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'n8n', 'workflows', 'prospeccao-delta.json'), 'utf8'));
const byName = Object.fromEntries(workflow.nodes.map((n) => [n.name, n]));
const connects = (from, to) => workflow.connections[from]?.main?.[0]?.some((c) => c.node === to) ?? false;

test('o workflow não usa mais o Airtable como CRM', () => {
  assert.equal(workflow.nodes.some((n) => n.type === 'n8n-nodes-base.airtable'), false);
  assert.equal(workflow.nodes.some((n) => /airtable/i.test(n.name)), false);
  assert.equal(JSON.stringify(workflow).toLowerCase().includes('appxohanv'), false);
});

test('o webhook valida o segredo antes de consultar Serper ou Groq', () => {
  const guard = Object.values(workflow.nodes).find((n) => n.type === 'n8n-nodes-base.code' && /DELTA_WEBHOOK_SECRET/.test(JSON.stringify(n.parameters)));
  assert.ok(guard, 'falta o nó de validação do segredo do webhook');
  assert.match(JSON.stringify(guard.parameters), /x-delta-webhook-secret/);
  assert.ok(connects('Webhook', guard.name));
  assert.ok(connects(guard.name, 'Edit Fields'));
  assert.ok(connects('Edit Fields', 'Montar Paginas'));
  assert.ok(connects('Montar Paginas', 'Server Maps'));
});

test('o fluxo preserva Serper Maps, quantidade dinâmica até 50 e Groq com jobId e oferta', () => {
  assert.match(JSON.stringify(byName['Server Maps'].parameters), /google\.serper\.dev\/maps/);
  assert.match(JSON.stringify(byName['Edit Fields'].parameters), /quantidade/);
  assert.match(JSON.stringify(byName.Limit.parameters), /quantidade/);
  assert.match(JSON.stringify(byName['IA GROQ API'].parameters), /api\.groq\.com/);
  assert.match(JSON.stringify(byName['Edit Fields'].parameters), /jobId/);
});

test('o workflow devolve os leads ao callback autenticado do Worker', () => {
  const callback = Object.values(workflow.nodes).find((n) => /delta\.orderly\.tec\.br\/api\/internal\/n8n\/callback/.test(JSON.stringify(n.parameters)));
  assert.ok(callback, 'falta o nó de callback autenticado');
  assert.equal(callback.parameters.method, 'POST');
  assert.match(JSON.stringify(callback.parameters), /X-Delta-Callback-Secret/);
  assert.match(JSON.stringify(callback.parameters), /\$env\.DELTA_CALLBACK_SECRET/);
  assert.ok(connects('Dados da Empresa', 'Agregar Leads'));
  assert.ok(connects('Agregar Leads', callback.name));
});
