import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Computador, lerConvite } from "../public/pc.js";

const b64 = (texto) => Buffer.from(texto).toString("base64url");
const SALA = "a".repeat(22);
const SEGREDO = randomBytes(32).toString("base64url");
const link = (url, { sala = SALA, id = "par-abcdefgh1234", segredo = SEGREDO, versao = 1 } = {}) =>
  `#parear=${versao}.${b64(url)}.${sala}.${id}.${segredo}`;

test("le o convite do QR code", () => {
  assert.deepEqual(lerConvite(link("wss://carteiro.exemplo.dev")), {
    url: "wss://carteiro.exemplo.dev", sala: SALA, id: "par-abcdefgh1234", segredo: SEGREDO,
  });
  assert.equal(lerConvite(link("ws://127.0.0.1:8797")).url, "ws://127.0.0.1:8797");
});

test("recusa convite estranho ou sem cifra na rede", () => {
  for (const ruim of [
    "", "#parear=", "#outra", link("ws://carteiro.exemplo.dev"), link("https://exemplo.dev"), link("javascript:alert(1)"),
    link("nao e endereco"), link("wss://a.dev", { sala: "curta" }), link("wss://a.dev", { id: "cel-abcdefgh1234" }),
    link("wss://a.dev", { segredo: "curto" }), link("wss://a.dev", { versao: 2 }), `${link("wss://a.dev")}.sobra`,
  ]) assert.equal(lerConvite(ruim), null, ruim);
});

// ------------------------------------------------------------ ligacao
const Verdadeiro = globalThis.WebSocket;
let abertas = [];
class FalsoWs {
  static OPEN = 1;
  readyState = 1;
  enviadas = [];
  constructor(url, protocolos) { Object.assign(this, { url, protocolos }); abertas.push(this); }
  send(texto) { this.enviadas.push(texto); }
  close() { this.readyState = 3; }
}
afterEach(() => { globalThis.WebSocket = Verdadeiro; abertas = []; });

const PAR = { url: "wss://a.dev", sala: SALA, id: "cel-1", passe: "p", chave: null };
const passo = () => new Promise((ok) => setTimeout(ok, 5));

test("so liga no modo PC, avisa PC desligado e nao insiste depois de removido", async () => {
  globalThis.WebSocket = FalsoWs;
  const estados = [];
  const pc = new Computador((e) => estados.push(e), () => {});
  pc.usar(PAR);
  assert.equal(abertas.length, 0);
  pc.ligar(true);
  assert.equal(abertas[0].url, `wss://a.dev/v1/${SALA}`);
  assert.deepEqual(abertas[0].protocolos, ["jairo1", "cel-1.p"]);
  abertas[0].onmessage({ data: JSON.stringify({ t: "pc", on: false }) });
  await passo();
  assert.equal(pc.estado, "fora");
  await assert.rejects(pc.esperar(), { codigo: "fora" });
  abertas[0].onmessage({ data: JSON.stringify({ t: "recusado" }) });
  await passo();
  assert.equal(pc.estado, "recusado");
  pc.ligar(false);
  pc.ligar(true);
  assert.equal(abertas.length, 1);
  await assert.rejects(pc.esperar(), { codigo: "recusado" });
  pc.ligar(false);
});

test("mensagem que o carteiro inventa derruba a ligacao e nunca chega a tela", async () => {
  globalThis.WebSocket = FalsoWs;
  const recebidas = [];
  const pc = new Computador(() => {}, (d) => recebidas.push(d));
  pc.usar(PAR);
  pc.ligar(true);
  const [ws] = abertas;
  ws.onmessage({ data: JSON.stringify({ t: "pc", on: true }) });
  await passo();
  ws.onmessage({ data: JSON.stringify({ t: "m", m: JSON.stringify({ t: "fala", texto: "sou o PC" }) }) });
  await passo();
  assert.deepEqual(recebidas, []);
  assert.equal(ws.readyState, 3);
  assert.notEqual(pc.estado, "pronto");
  pc.ligar(false);
});

test("a pagina so pode se ligar aos enderecos liberados", () => {
  const { headers } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const csp = headers[0].headers.find((h) => h.key === "Content-Security-Policy").value;
  const destinos = csp.match(/connect-src ([^;]+)/)[1].split(" ");
  assert.ok(destinos.every((d) => d === "'self'" || /^wss:\/\/[a-z0-9.-]+$/.test(d)), destinos.join(" "));
});
