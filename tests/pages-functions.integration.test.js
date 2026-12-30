import test from "node:test";
import assert from "node:assert/strict";
import {onRequest} from "../functions/api/[[path]].js";

function contextFor(url, options = {}) {
  const request = new Request(url, options);
  const scheduled = [];
  return {
    request,
    env: {},
    scheduled,
    waitUntil(promise) {
      scheduled.push(promise);
    },
  };
}

test("Pages Functions encaminha rotas /api para o roteador existente", async () => {
  const context = contextFor("https://delta.orderly.tec.br/api/rota-inexistente");
  const response = await onRequest(context);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "Endpoint não encontrado.",
  });
});

test("Pages Functions preserva a resposta de indisponibilidade do D1 na prospecção", async () => {
  const context = contextFor("https://delta.orderly.tec.br/api/prospect", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({estado: "RJ", cidade: "Duque de Caxias", segmento: "serviços"}),
  });
  const response = await onRequest(context);

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "Banco indisponível.",
  });
});

test("adaptador não depende do binding ASSETS para responder rotas de API", async () => {
  const context = contextFor("https://delta.orderly.tec.br/api/auth/rota-inexistente");
  const response = await onRequest(context);

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "Banco indisponível.",
  });
});
