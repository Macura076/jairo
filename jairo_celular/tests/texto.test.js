import assert from "node:assert/strict";
import test from "node:test";
import { comandoLocal, Fragmentador, juntarResultados, limparParaFala } from "../public/texto.js";

test("limpa markdown, links, citacoes e emojis", () => {
  assert.equal(limparParaFala("**Oi** 😀, veja [o site](https://a.com)【4†L1】 , tá?"), "Oi, veja o site, tá?");
  assert.equal(limparParaFala("- um\n- dois"), "um dois");
  assert.equal(limparParaFala("São 25 graus, R$ 10,50."), "São 25 graus, R$ 10,50.");
});

test("fragmenta sem perder nem repetir texto", () => {
  const original = "Oi! Hoje está um dia bonito para sair de casa, viu? Leve um casaco. Mais tarde pode esfriar bastante na cidade, e a chuva deve chegar no começo da noite segundo a previsão. Fim";
  const f = new Fragmentador();
  const partes = [];
  for (const letra of original) partes.push(...f.alimentar(letra));
  assert.ok(partes.length >= 2);
  assert.equal([...partes, f.finalizar()].join(" "), original);
  assert.equal(f.finalizar(), "");
});

test("junta resultados repetidos do Android", () => {
  assert.equal(juntarResultados(["que", "que horas", "que horas são"]), "que horas são");
  assert.equal(juntarResultados(["bom dia", " tudo bem"]), "bom dia tudo bem");
  assert.equal(juntarResultados([]), "");
});

test("comandos locais so com a frase inteira", () => {
  assert.equal(comandoLocal("Tchau, Jairo!"), "parar");
  assert.equal(comandoLocal("Jairo, para."), "parar");
  assert.equal(comandoLocal("nova conversa"), "nova");
  assert.equal(comandoLocal("para que serve um capacitor"), null);
  assert.equal(comandoLocal("Jairo"), null);
});
