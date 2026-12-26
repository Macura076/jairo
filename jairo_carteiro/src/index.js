// Carteiro do Jairo: liga o celular ao PC. So repassa mensagens ja cifradas (AES-GCM entre os dois);
// nao tem a chave, entao nao consegue ler nem inventar comandos. Nao registra nada.
//
// Endereco: wss://<host>/v1/<sala>
//   PC:      cabecalhos X-Jairo-Chave (libera criar sala neste carteiro) e X-Jairo-Segredo
//            (a sala e o hash dele: so quem tem o segredo ocupa o lugar do PC)
//   celular: Sec-WebSocket-Protocol "jairo1, <id>.<passe>"; o PC manda ao carteiro a lista de
//            hashes de passes validos, e quem nao esta nela e recusado
import { DurableObject } from "cloudflare:workers";

const PROTOCOLO = "jairo1";
const MAX_CELULAR = 8 * 1024;
const MAX_PC = 64 * 1024;
const MAX_CONEXOES = 8;
const JANELA = 10_000;
const MAX_POR_JANELA = 40;

export const CODIGOS = { substituido: 4001, recusado: 4003, excesso: 4008, formato: 4009, refazer: 4010 };

const base64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const sha256 = async (texto) => base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));

/** Compara pelos hashes: tamanho fixo e sem revelar onde os textos diferem. */
async function iguais(a, b) {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  let diferenca = 0;
  for (let i = 0; i < ha.length; i += 1) diferenca |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diferenca === 0;
}

const recusar = (status) => new Response(null, { status });

export default {
  async fetch(pedido, env) {
    const achado = new URL(pedido.url).pathname.match(/^\/v1\/([\w-]{22})$/);
    if (!achado) return recusar(404);
    if (pedido.headers.get("Upgrade")?.toLowerCase() !== "websocket") return recusar(426);
    if (env.LIMITE) {
      const { success } = await env.LIMITE.limit({ key: pedido.headers.get("CF-Connecting-IP") || "local" });
      if (!success) return recusar(429);
    }

    const sala = achado[1];
    const internos = new Headers({ Upgrade: "websocket" });
    const segredo = pedido.headers.get("X-Jairo-Segredo");
    if (segredo !== null) {
      if (!env.CHAVE_PC || !(await iguais(pedido.headers.get("X-Jairo-Chave") || "", env.CHAVE_PC))) return recusar(401);
      if (segredo.length < 40 || (await sha256(`sala|${segredo}`)).slice(0, 22) !== sala) return recusar(403);
      internos.set("X-Papel", "pc");
    } else {
      if (!(env.ORIGENS || "").split(",").includes(pedido.headers.get("Origin"))) return recusar(403);
      const [protocolo, credencial = ""] = (pedido.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((p) => p.trim());
      const [, id, passe] = credencial.match(/^([\w-]{4,24})\.([\w-]{40,64})$/) || [];
      if (protocolo !== PROTOCOLO || !id) return recusar(400);
      internos.set("X-Papel", "celular");
      internos.set("X-Id", id);
      internos.set("X-Hash", await sha256(passe));
    }
    const objeto = env.SALAS.get(env.SALAS.idFromName(sala));
    return objeto.fetch(new Request("https://sala/", { headers: internos }));
  },
};

export class Sala extends DurableObject {
  #permitidos = null; // { id: { h: hash do passe, ate: vencimento em ms ou null } }
  #ritmo = new Map();

  constructor(ctx, env) {
    super(ctx, env);
    // responde "ping" sem acordar a sala: conexao parada nao gasta o plano gratis
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async #lista() {
    this.#permitidos ??= (await this.ctx.storage.get("permitidos")) || {};
    return this.#permitidos;
  }

  #abertos(tipo) {
    return this.ctx.getWebSockets(tipo).filter((ws) => ws.readyState === WebSocket.OPEN && !ws.deserializeAttachment()?.fora);
  }

  #enviar(ws, dados) {
    try {
      ws.send(JSON.stringify(dados));
    } catch {
      // fechou no meio do caminho: o evento de fechamento cuida do resto
    }
  }

  /** Marca como fora antes de fechar: o fechamento demora, e ate la ele nao pode mais participar. */
  #fechar(ws, motivo) {
    ws.serializeAttachment({ ...ws.deserializeAttachment(), fora: true });
    try {
      ws.close(CODIGOS[motivo], motivo);
    } catch {
      // ja estava fechado
    }
  }

  async #vale(id, hash) {
    const item = (await this.#lista())[id];
    return Boolean(item && item.h === hash && (!item.ate || Date.now() < item.ate));
  }

  async fetch(pedido) {
    const [cliente, servidor] = Object.values(new WebSocketPair());
    if (pedido.headers.get("X-Papel") === "pc") {
      this.#abertos("pc").forEach((ws) => this.#fechar(ws, "substituido"));
      this.ctx.acceptWebSocket(servidor, ["pc"]);
      servidor.serializeAttachment({ papel: "pc" });
      this.#abertos("celular").forEach((ws) => this.#enviar(ws, { t: "pc", on: true }));
      return new Response(null, { status: 101, webSocket: cliente });
    }

    const [id, hash] = [pedido.headers.get("X-Id"), pedido.headers.get("X-Hash")];
    const resposta = { status: 101, webSocket: cliente, headers: { "Sec-WebSocket-Protocol": PROTOCOLO } };
    if (!(await this.#vale(id, hash))) {
      // aceita, avisa e fecha: num erro de HTTP a pagina nao saberia que foi recusada
      servidor.accept();
      servidor.send(JSON.stringify({ t: "recusado" }));
      servidor.close(CODIGOS.recusado, "recusado");
      return new Response(null, resposta);
    }
    const conexoes = this.#abertos("celular");
    if (conexoes.length >= MAX_CONEXOES) this.#sair(conexoes[0], "excesso");
    this.ctx.acceptWebSocket(servidor, ["celular"]);
    servidor.serializeAttachment({ papel: "celular", c: crypto.randomUUID(), id, h: hash });
    this.#enviar(servidor, { t: "pc", on: this.#abertos("pc").length > 0 });
    return new Response(null, resposta);
  }

  async webSocketMessage(ws, dados) {
    const eu = ws.deserializeAttachment();
    if (!eu || eu.fora) return;
    if (typeof dados !== "string" || dados.length > (eu.papel === "pc" ? MAX_PC : MAX_CELULAR)) return this.#sair(ws, "formato");
    if (eu.papel === "pc") return this.#doPc(ws, dados);
    if (this.#rapidoDemais(eu.c)) return this.#sair(ws, "excesso");
    if (!(await this.#vale(eu.id, eu.h))) return this.#sair(ws, "recusado");
    this.#abertos("pc").forEach((pc) => this.#enviar(pc, { t: "de", c: eu.c, id: eu.id, m: dados }));
  }

  async #doPc(ws, dados) {
    let msg;
    try {
      msg = JSON.parse(dados);
    } catch {
      return this.#fechar(ws, "formato");
    }
    if (msg?.t === "para") {
      const alvo = this.#abertos("celular").find((c) => c.deserializeAttachment().c === msg.c);
      if (alvo) this.#enviar(alvo, { t: "m", m: String(msg.m) });
    } else if (msg?.t === "derrubar") {
      const alvo = this.#abertos("celular").find((c) => c.deserializeAttachment().c === msg.c);
      if (alvo) this.#fechar(alvo, "refazer"); // a conversa cifrada desandou: o celular recomeca
    } else if (msg?.t === "permitidos" && msg.lista && typeof msg.lista === "object") {
      this.#permitidos = Object.fromEntries(Object.entries(msg.lista).slice(0, 20).map(([id, item]) => [id, { h: String(item?.h), ate: Number(item?.ate) || null }]));
      await this.ctx.storage.put("permitidos", this.#permitidos);
      for (const celular of this.#abertos("celular")) {
        const { id, h } = celular.deserializeAttachment();
        if (!(await this.#vale(id, h))) this.#fechar(celular, "recusado");
      }
    }
  }

  #rapidoDemais(c) {
    const agora = Date.now();
    const ritmo = this.#ritmo.get(c);
    if (!ritmo || agora - ritmo.inicio > JANELA) {
      this.#ritmo.set(c, { inicio: agora, total: 1 });
      return false;
    }
    ritmo.total += 1;
    return ritmo.total > MAX_POR_JANELA;
  }

  /** Fecha e avisa o outro lado (o evento de fechamento ignora quem ja esta marcado como fora). */
  #sair(ws, motivo) {
    const eu = ws.deserializeAttachment();
    this.#fechar(ws, motivo);
    this.#avisarSaida(eu);
  }

  #avisarSaida(eu) {
    if (eu?.papel === "pc") {
      if (!this.#abertos("pc").length) this.#abertos("celular").forEach((ws) => this.#enviar(ws, { t: "pc", on: false }));
    } else if (eu?.c) {
      this.#ritmo.delete(eu.c);
      this.#abertos("pc").forEach((pc) => this.#enviar(pc, { t: "saiu", c: eu.c }));
    }
  }

  webSocketClose(ws) {
    const eu = ws.deserializeAttachment();
    if (!eu?.fora) this.#sair(ws, "substituido");
  }

  webSocketError(ws) {
    this.webSocketClose(ws);
  }
}
