// Sobe o carteiro de verdade (wrangler dev, so nesta maquina) e tenta usar e abusar dele.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORTA = 8797;
const BASE = `ws://127.0.0.1:${PORTA}/v1/`;
const CHAVE = "chave-so-de-teste";
const ORIGEM = "http://localhost:4330";
const hash = (t) => createHash("sha256").update(t).digest("base64url");
const segredoNovo = () => randomBytes(32).toString("base64url");
const salaDe = (segredo) => hash(`sala|${segredo}`).slice(0, 22);
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

let processo;
const pasta = mkdtempSync(join(tmpdir(), "carteiro-"));

before(async () => {
  processo = spawn(
    `npx --yes wrangler@4 dev --port ${PORTA} --ip 127.0.0.1 --persist-to "${pasta}" --var CHAVE_PC:${CHAVE} --var ORIGENS:${ORIGEM} --show-interactive-dev-session=false`,
    { cwd: new URL("..", import.meta.url), shell: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } },
  );
  let saida = "";
  processo.stdout.on("data", (d) => { saida += d; });
  processo.stderr.on("data", (d) => { saida += d; });
  for (let i = 0; i < 240; i += 1) {
    if (await fetch(`http://127.0.0.1:${PORTA}/`).then((r) => r.status === 404, () => false)) return;
    await pausa(500);
  }
  throw new Error(`o carteiro nao subiu:\n${saida}`);
}, { timeout: 150_000 });

after(async () => {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(processo.pid), "/T", "/F"]);
  else processo.kill();
  await pausa(500);
  rmSync(pasta, { recursive: true, force: true, maxRetries: 5 });
});

/** Abre e guarda tudo o que chega; `proxima(t)` espera a proxima mensagem daquele tipo. */
function abrir(sala, opcoes) {
  const ws = new WebSocket(BASE + sala, opcoes);
  const caixa = [];
  const conexao = {
    ws, caixa,
    aberta: new Promise((ok, falha) => {
      ws.addEventListener("open", ok);
      ws.addEventListener("error", () => falha(new Error("recusada no aperto de mao")));
    }),
    fechada: new Promise((ok) => ws.addEventListener("close", (e) => ok(e.code))),
    enviar: (d) => ws.send(typeof d === "string" ? d : JSON.stringify(d)),
    async proxima(t) {
      for (let i = 0; i < 100; i += 1) {
        const posicao = caixa.findIndex((m) => m.t === t);
        if (posicao >= 0) return caixa.splice(posicao, 1)[0];
        await pausa(20);
      }
      throw new Error(`nao chegou "${t}"; caixa: ${JSON.stringify(caixa)}`);
    },
  };
  conexao.aberta.catch(() => {});
  ws.addEventListener("message", (e) => caixa.push(e.data === "pong" ? { t: "pong" } : JSON.parse(e.data)));
  return conexao;
}
const abrirPc = (segredo, extra = {}) =>
  abrir(salaDe(segredo), { headers: { "X-Jairo-Chave": CHAVE, "X-Jairo-Segredo": segredo, ...extra } });
const abrirCelular = (sala, id, passe, origem = ORIGEM) =>
  abrir(sala, { protocols: ["jairo1", `${id}.${passe}`], headers: { Origin: origem } });

async function par() {
  const segredo = segredoNovo();
  const passe = segredoNovo();
  const pc = abrirPc(segredo);
  await pc.aberta;
  pc.enviar({ t: "permitidos", lista: { cel1: { h: hash(passe), ate: null } } });
  await pausa(150);
  return { segredo, passe, pc, sala: salaDe(segredo) };
}

test("entrega nos dois sentidos sem mexer no conteudo", async () => {
  const { pc, passe, sala } = await par();
  const cel = abrirCelular(sala, "cel1", passe);
  await cel.aberta;
  assert.equal(cel.ws.protocol, "jairo1");
  assert.equal((await cel.proxima("pc")).on, true);
  cel.enviar("conteudo-cifrado");
  const recebida = await pc.proxima("de");
  assert.deepEqual([recebida.id, recebida.m], ["cel1", "conteudo-cifrado"]);
  pc.enviar({ t: "para", c: recebida.c, m: "resposta" });
  assert.equal((await cel.proxima("m")).m, "resposta");
  const outra = abrirCelular(sala, "cel1", passe);
  outra.aberta.then(() => outra.enviar("estranha"));
  pc.enviar({ t: "derrubar", c: (await pc.proxima("de")).c });
  assert.equal(await outra.fechada, 4010);
  cel.ws.close();
  assert.equal((await pc.proxima("saiu")).c, recebida.c);
  pc.ws.close();
});

test("responde ping sozinho", async () => {
  const { pc } = await par();
  pc.enviar("ping");
  await pc.proxima("pong");
  pc.ws.close();
});

test("avisa o celular quando o PC sai e quando volta", async () => {
  const { pc, passe, sala, segredo } = await par();
  const cel = abrirCelular(sala, "cel1", passe);
  assert.equal((await cel.proxima("pc")).on, true);
  pc.ws.close();
  assert.equal((await cel.proxima("pc")).on, false);
  const volta = abrirPc(segredo);
  assert.equal((await cel.proxima("pc")).on, true);
  volta.ws.close();
  cel.ws.close();
});

test("com o PC desligado o celular pareado entra e e avisado", async () => {
  const { pc, passe, sala } = await par();
  pc.ws.close();
  await pausa(200);
  const cel = abrirCelular(sala, "cel1", passe);
  assert.equal((await cel.proxima("pc")).on, false);
  cel.ws.close();
});

test("recusa passe errado, id inventado, passe vencido e celular removido", async () => {
  const { pc, passe, sala } = await par();
  assert.equal(await abrirCelular(sala, "cel1", segredoNovo()).fechada, 4003);
  assert.equal(await abrirCelular(sala, "outro", passe).fechada, 4003);
  assert.equal(await abrirCelular(salaDe(segredoNovo()), "cel1", passe).fechada, 4003);

  const cel = abrirCelular(sala, "cel1", passe);
  await cel.proxima("pc");
  pc.enviar({ t: "permitidos", lista: { cel1: { h: hash(passe), ate: Date.now() - 1 } } });
  assert.equal(await cel.fechada, 4003);
  pc.enviar({ t: "permitidos", lista: {} });
  await pausa(100);
  assert.equal(await abrirCelular(sala, "cel1", passe).fechada, 4003);
  assert.equal(pc.caixa.filter((m) => m.t === "de").length, 0);
  pc.ws.close();
});

test("ninguem ocupa o lugar do PC sem o segredo e a chave", async () => {
  const { pc, segredo, sala } = await par();
  const tentar = (cabecalhos) => assert.rejects(abrir(sala, { headers: cabecalhos }).aberta);
  await tentar({ "X-Jairo-Chave": CHAVE, "X-Jairo-Segredo": segredoNovo() });
  await tentar({ "X-Jairo-Chave": "errada", "X-Jairo-Segredo": segredo });
  await tentar({ "X-Jairo-Segredo": segredo });
  // cabecalhos internos forjados nao valem nada
  await tentar({ "X-Papel": "pc", Origin: ORIGEM });
  assert.equal(pc.ws.readyState, WebSocket.OPEN);
  pc.ws.close();
});

test("recusa outra origem e enderecos estranhos", async () => {
  const { pc, passe, sala } = await par();
  await assert.rejects(abrirCelular(sala, "cel1", passe, "https://site-malicioso.example").aberta);
  await assert.rejects(abrir(`${sala}/x`, {}).aberta);
  await assert.rejects(abrir(sala, { headers: { Origin: ORIGEM } }).aberta);
  assert.equal((await fetch(`http://127.0.0.1:${PORTA}/v1/${sala}`)).status, 426);
  pc.ws.close();
});

test("derruba mensagem grande demais e enxurrada", async () => {
  const { pc, passe, sala } = await par();
  const grande = abrirCelular(sala, "cel1", passe);
  await grande.proxima("pc");
  grande.enviar("x".repeat(9000));
  assert.equal(await grande.fechada, 4009);
  const rapido = abrirCelular(sala, "cel1", passe);
  await rapido.proxima("pc");
  for (let i = 0; i < 60; i += 1) rapido.enviar("a");
  assert.equal(await rapido.fechada, 4008);
  await pausa(100);
  assert.ok(pc.caixa.filter((m) => m.t === "de").length <= 40);
  pc.ws.close();
});

test("um PC novo substitui o antigo, e o celular continua ligado", async () => {
  const { pc, passe, sala, segredo } = await par();
  const cel = abrirCelular(sala, "cel1", passe);
  await cel.proxima("pc");
  const novo = abrirPc(segredo);
  assert.equal(await pc.fechada, 4001);
  assert.equal((await cel.proxima("pc")).on, true);
  await pausa(200);
  assert.equal(cel.caixa.some((m) => m.t === "pc" && m.on === false), false);
  cel.enviar("oi");
  assert.equal((await novo.proxima("de")).m, "oi");
  novo.ws.close();
  cel.ws.close();
});
