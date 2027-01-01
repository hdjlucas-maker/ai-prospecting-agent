import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeCsvCell } from '../src/lead-intel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

test('protege planilha CSV contra injeção de fórmulas maliciosas no Excel (OWASP)', () => {
  assert.equal(sanitizeCsvCell('=CMD|\x27 /C calc\x27!A0'), "\x27=CMD|\x27 /C calc\x27!A0");
  assert.equal(sanitizeCsvCell('+55 11 91610-6330'), "\x27+55 11 91610-6330");
  assert.equal(sanitizeCsvCell('@SUM(1+1)'), "\x27@SUM(1+1)");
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
