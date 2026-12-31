import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { createTestDb } from './helpers/d1.js';

test('GET /api/health confirma conexão com o D1', async () => {
  const { d1 } = createTestDb();
  const res = await worker.fetch(new Request('https://delta.orderly.tec.br/api/health'), { DB: d1 });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, database: 'ok' });
});

test('GET /api/health responde 503 quando o D1 não responde', async () => {
  const brokenDb = {
    prepare() {
      return {
        async first() {
          throw new Error('D1 indisponível');
        },
      };
    },
  };
  const res = await worker.fetch(new Request('https://delta.orderly.tec.br/api/health'), { DB: brokenDb });
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(body.database, 'error');
});
