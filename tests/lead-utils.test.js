import test from "node:test";
import assert from "node:assert/strict";
import { buildWhatsAppUrl, normalizeBrazilianPhone } from "../src/lead-utils.js";

test("normaliza telefone móvel brasileiro com DDI e formatação", () => {
  assert.equal(normalizeBrazilianPhone("+55 (21) 97662-0148"), "5521976620148");
});

test("normaliza telefone fixo brasileiro sem DDI", () => {
  assert.equal(normalizeBrazilianPhone("(21) 3456-7890"), "552134567890");
});

test("rejeita telefone incompleto ou inválido", () => {
  assert.equal(normalizeBrazilianPhone("123"), null);
  assert.equal(normalizeBrazilianPhone("5500000000000"), null);
  assert.equal(normalizeBrazilianPhone("(21) 17662-0148"), null);
});

test("gera link WhatsApp com mensagem codificada", () => {
  assert.equal(
    buildWhatsAppUrl("21 97662-0148", "Olá! Podemos conversar?"),
    "https://wa.me/5521976620148?text=Ol%C3%A1!%20Podemos%20conversar%3F",
  );
});

test("não gera link WhatsApp para telefone inválido", () => {
  assert.equal(buildWhatsAppUrl("abc", "Olá"), null);
});
