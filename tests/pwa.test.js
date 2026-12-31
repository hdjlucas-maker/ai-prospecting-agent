import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(__dirname, '..', 'site');
const read = (name) => fs.readFileSync(path.join(SITE, name), 'utf8');
const htmlPages = ['index.html', 'planos.html', 'acesso.html', 'crm.html', 'faq.html', 'como-usar.html', 'videos.html'];

test('manifest PWA declara nome, standalone e ícones 192 e 512', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.name, 'Delta B2B');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192' && i.type === 'image/png'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.type === 'image/png'));
});

test('ícones PNG existem com dimensões corretas e favicon SVG existe', () => {
  assert.match(read('favicon.svg'), /<svg/);
  for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512]]) {
    const buf = fs.readFileSync(path.join(SITE, name));
    assert.equal(buf.readUInt32BE(16), size, `${name} largura`);
    assert.equal(buf.readUInt32BE(20), size, `${name} altura`);
  }
});

test('service worker instala cache do app shell sem_cachear rotas de API', () => {
  const sw = read('sw.js');
  assert.match(sw, /addEventListener\(['"]install['"]/);
  assert.match(sw, /addEventListener\(['"]activate['"]/);
  assert.match(sw, /addEventListener\(['"]fetch['"]/);
  assert.match(sw, /\/api\//);
  assert.doesNotMatch(sw, /cache\.match\(request\)[\s\S]*?\/api\/\s*\)/);
});

test('todas as páginas públicas têm favicon, manifest e navegação sem marcar terceiros', () => {
  for (const page of htmlPages) {
    const html = read(page);
    assert.match(html, /rel="icon"/, `${page} favicon`);
    assert.match(html, /manifest\.webmanifest/, `${page} manifest`);
    assert.doesNotMatch(html, /InfinitePay|Airtable|airtable\.com/i, `${page} não deve anunciar terceiros`);
  }
  assert.ok(read('faq.html').includes('delta@orderly.tec.br'));
  assert.match(read('index.html'), /hero-space/);
});
