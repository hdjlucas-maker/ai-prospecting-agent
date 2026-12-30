import test from "node:test";
import assert from "node:assert/strict";
import {onRequest} from "../functions/api/[[path]].js";

test("Pages Functions encaminha rotas /api para o roteador existente", async () => {
  const request = new Request("https://delta.orderly.tec.br/api/rota-inexistente");
  const response = await onRequest({
    request,
    env: {},
    waitUntil() {},
  });

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "Endpoint não encontrado.",
  });
});
