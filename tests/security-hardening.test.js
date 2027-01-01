import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeCsvCell } from '../src/lead-intel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

test('protege planilha CSV contra injeção de fórmulas maliciosas no Excel (OWASP)', () => {
  assert.equal(sanitizeCsvCell('=CMD| calc!A0'), "'=CMD| calc!A0");
  assert.equal(sanitizeCsvCell('+55 11 91610-6330'), "'+55 11 91610-6330");
  assert.equal(sanitizeCsvCell('@SUM(1+1)'), "'@SUM(1+1)");
  assert.equal(sanitizeCsvCell('Essenza Estética Avançada'), 'Essenza Estética Avançada');
});

test('headers de segurança HTTP (CSP, X-Frame-Options, nosniff) e .gitignore estão ativos', () => {
  const headers = fs.readFileSync(path.join(ROOT, 'site', '_headers'), 'utf8');
  assert.match(headers, /X-Frame-Options:\s*DENY/);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /frame-ancestors 'none'/);

  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /\.dev\.vars/);
  assert.match(gitignore, /FLUXO-\*\.json/);
});

test('pagina de chegada /acesso apresenta landing page completa com login Google ativo', () => {
  const acesso = fs.readFileSync(path.join(ROOT, 'site', 'acesso.html'), 'utf8');
  assert.match(acesso, /\/api\/auth\/google\/start/);
  assert.match(acesso, /Continuar com Google ↗/);
  assert.match(acesso, /id="como-funciona"/);
  assert.match(acesso, /id="recursos"/);
  assert.match(acesso, /id="segmentos"/);
  assert.match(acesso, /id="planos"/);
  assert.match(acesso, /R\$ 298,97/);
  assert.match(acesso, /R\$ 497,99/);
});

test('pagina de chegada /acesso apresenta landing page completa com login Google ativo', () => {
  const acesso = fs.readFileSync(path.join(ROOT, 'site', 'acesso.html'), 'utf8');
  assert.match(acesso, /\/api\/auth\/google\/start/);
  assert.match(acesso, /Continuar com Google ↗/);
  assert.match(acesso, /id="como-funciona"/);
  assert.match(acesso, /id="recursos"/);
  assert.match(acesso, /id="segmentos"/);
  assert.match(acesso, /id="planos"/);
  assert.match(acesso, /R\$ 298,97/);
  assert.match(acesso, /R\$ 497,99/);
});
