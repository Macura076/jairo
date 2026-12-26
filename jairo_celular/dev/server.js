// Teste local: serve public/ e api/ como a Vercel, so em 127.0.0.1.
// Entre com a chave de teste CHAVE_TESTE: aqui, e so aqui, ela e trocada pela chave do .env do jairo_new
// na hora de chamar o Groq. A chave de verdade nunca passa pelo navegador.
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { parseEnv } from "node:util";

const RAIZ = fileURLToPath(new URL("..", import.meta.url));
const PUBLICO = join(RAIZ, "public");
const PORTA = Number(process.env.PORT) || 4330;

for (const arquivo of [".env", "../jairo_new/.env", ".env.exemplo"]) {
  const caminho = join(RAIZ, arquivo);
  if (!existsSync(caminho)) continue;
  for (const [nome, valor] of Object.entries(parseEnv(readFileSync(caminho, "utf8")))) {
    if (valor && !process.env[nome]) process.env[nome] = valor;
  }
}

export const CHAVE_TESTE = "gsk_teste-local-do-jairo-celular";
const chaveReal = process.env.JAIRO_IA_KEY || process.env.GROQ_API_KEY || "";
const fetchReal = globalThis.fetch;
globalThis.fetch = (url, opcoes = {}) => {
  const doTeste = opcoes.headers?.Authorization === `Bearer ${CHAVE_TESTE}`;
  if (doTeste && chaveReal && String(url).startsWith("https://api.groq.com/")) {
    return fetchReal(url, { ...opcoes, headers: { ...opcoes.headers, Authorization: `Bearer ${chaveReal}` } });
  }
  return fetchReal(url, opcoes);
};

const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
};
const { headers: regras } = JSON.parse(readFileSync(join(RAIZ, "vercel.json"), "utf8"));
const SEGURANCA = Object.fromEntries(regras[0].headers.map((h) => [h.key, h.value]));
// o carteiro de teste (npx wrangler dev, na pasta jairo_carteiro) roda nesta maquina
SEGURANCA["Content-Security-Policy"] = SEGURANCA["Content-Security-Policy"].replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:8797");
const ROTAS = {
  "/api/chave": await import("../api/chave.js"),
  "/api/conversar": await import("../api/conversar.js"),
  "/api/ouvir": await import("../api/ouvir.js"),
};

async function responder(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PORTA}`);
  const rota = ROTAS[url.pathname];
  if (rota) {
    const funcao = rota[req.method];
    if (!funcao) return new Response(null, { status: 405 });
    const desistiu = new AbortController();
    res.on("close", () => desistiu.abort());
    const temCorpo = !["GET", "HEAD"].includes(req.method);
    return funcao(new Request(url, {
      method: req.method, headers: req.headers, signal: desistiu.signal,
      ...(temCorpo ? { body: Readable.toWeb(req), duplex: "half" } : {}),
    }));
  }
  const caminho = normalize(join(PUBLICO, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)));
  if (!caminho.startsWith(PUBLICO + sep)) return new Response(null, { status: 404 });
  try {
    return new Response(await readFile(caminho), {
      headers: { "Content-Type": TIPOS[extname(caminho)] || "application/octet-stream", "Cache-Control": "no-store" },
    });
  } catch {
    return new Response("Nao encontrado", { status: 404 });
  }
}

createServer(async (req, res) => {
  try {
    const resposta = await responder(req, res);
    res.writeHead(resposta.status, { ...SEGURANCA, ...Object.fromEntries(resposta.headers) });
    if (!resposta.body) return res.end();
    Readable.fromWeb(resposta.body).on("error", () => res.destroy()).pipe(res);
  } catch (erro) {
    console.error(erro);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PORTA, "127.0.0.1", () => console.log(`Jairo do celular em http://localhost:${PORTA}`));
