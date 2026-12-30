import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const workflow = JSON.parse(readFileSync(new URL("../n8n/workflows/prospeccao-delta.json", import.meta.url), "utf8"));
const byName = name => workflow.nodes.find(node => node.name === name);
const targets = name => (workflow.connections[name]?.main || []).flat().map(edge => edge.node);

test("webhook responde imediatamente para manter a execução assíncrona no n8n", () => {
  assert.equal(byName("Webhook").parameters.responseMode, "onReceived");
});

test("webhook valida segredo antes de iniciar Serper", () => {
  assert.match(byName("Validar segredo do Worker").parameters.conditions.conditions[0].leftValue, /DELTA_WEBHOOK_SECRET/);
  assert.deepEqual(targets("Validar segredo do Worker"), ["Edit Fields", "Registrar falha de autenticação"]);
});

test("pipeline preserva Serper, Groq e Airtable", () => {
  assert.ok(byName("Server Maps"));
  assert.ok(byName("IA GROQ API"));
  assert.ok(byName("Airtable"));
  assert.ok(targets("Airtable").includes("Agrupar leads para D1"));
});

test("resultado e lista vazia seguem para o callback D1 autenticado", () => {
  assert.ok(targets("Agrupar leads para D1").includes("Salvar resultado no Delta D1"));
  assert.ok(targets("Nenhum lead encontrado").includes("Salvar resultado no Delta D1"));
  assert.match(byName("Salvar resultado no Delta D1").parameters.headerParameters.parameters.find(header => header.name === "X-Delta-Callback-Secret").value, /DELTA_CALLBACK_SECRET/);
  assert.equal(byName("Salvar resultado no Delta D1").retryOnFail, true);
});

test("falha de autenticação do webhook é reportada ao Worker", () => {
  assert.ok(targets("Registrar falha de autenticação").includes("Notificar falha ao Delta"));
});
