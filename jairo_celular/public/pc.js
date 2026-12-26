// Ligacao do celular com o Jairo do computador, pelo carteiro. Tudo o que passa por la vai cifrado
// (cifra.js); o carteiro so entrega.
import { derivar, Sessao } from "./cifra.js";

const PROTOCOLO = "jairo1";
const FECHOU = { recusado: 4003 };
const ESPERA_PONG = 4000;
const PULSO = 25000;

const erro = (codigo) => Object.assign(new Error(codigo), { codigo });

// ------------------------------------------------------------ o que fica guardado neste aparelho
// IndexedDB, e nao localStorage: guarda a CryptoKey sem que ninguem (nem esta pagina) leia o valor.
function banco(modo, funcao) {
  return new Promise((ok, falha) => {
    const abrir = indexedDB.open("jairo", 1);
    abrir.onupgradeneeded = () => abrir.result.createObjectStore("pc");
    abrir.onerror = () => falha(abrir.error);
    abrir.onsuccess = () => {
      const tr = abrir.result.transaction("pc", modo);
      const pedido = funcao(tr.objectStore("pc"));
      tr.oncomplete = () => { abrir.result.close(); ok(pedido.result); };
      tr.onerror = tr.onabort = () => { abrir.result.close(); falha(tr.error); };
    };
  });
}
const lerPar = () => banco("readonly", (o) => o.get("par")).catch(() => undefined);
const gravarPar = (par) => banco("readwrite", (o) => o.put(par, "par"));
const apagarPar = () => banco("readwrite", (o) => o.delete("par"));

/** Le o convite do QR code (#parear=1.<carteiro>.<sala>.<id>.<segredo>) ou devolve null. */
export function lerConvite(fragmento) {
  const achado = fragmento.match(/^#parear=1\.([\w-]+)\.([\w-]{22})\.(par-[\w-]{8,20})\.([\w-]{43})$/);
  if (!achado) return null;
  try {
    const url = atob(achado[1].replaceAll("-", "+").replaceAll("_", "/"));
    const { protocol, hostname } = new URL(url);
    if (protocol !== "wss:" && !(protocol === "ws:" && ["localhost", "127.0.0.1"].includes(hostname))) return null;
    return { url, sala: achado[2], id: achado[3], segredo: achado[4] };
  } catch {
    return null;
  }
}

/** Uma conexao com o PC: abre, combina as chaves e entrega as mensagens ja abertas, em ordem. */
class Conexao {
  #ws;
  #sessao = null;
  #pronta = false;
  #entrada = Promise.resolve();
  #saida = Promise.resolve();
  #ouvinte;
  #pulso;
  #vigia;

  /** ouvinte: { pronto(dados), pc(ligado), mensagem(dados), fechou(recusado) } */
  constructor({ url, sala, id, passe, chave }, ouvinte) {
    this.#ouvinte = ouvinte;
    this.#ws = new WebSocket(`${url}/v1/${sala}`, [PROTOCOLO, `${id}.${passe}`]);
    this.#ws.onmessage = ({ data }) => {
      clearTimeout(this.#vigia);
      if (data === "pong") return;
      this.#entrada = this.#entrada.then(() => this.#tratar(JSON.parse(data), id, chave)).catch(() => this.fechar());
    };
    this.#ws.onclose = ({ code }) => this.#acabou(code === FECHOU.recusado);
    this.#pulso = setInterval(() => this.conferir(), PULSO);
  }

  async #tratar(msg, id, chave) {
    if (!this.#ouvinte) return;
    if (msg.t === "recusado") return this.#acabou(true);
    if (msg.t === "pc") {
      this.#pronta = false;
      this.#sessao = msg.on ? new Sessao(chave, id) : null;
      this.#ouvinte.pc(msg.on);
      if (msg.on) this.#ws.send(JSON.stringify({ ola: this.#sessao.ola }));
      return;
    }
    if (msg.t !== "m" || !this.#sessao) return;
    const envelope = JSON.parse(msg.m);
    if (envelope.ola) return this.#sessao.combinar(envelope.ola);
    const dados = await this.#sessao.abrir(envelope);
    if (dados.t === "pronto" && !this.#pronta) {
      this.#pronta = true; // o PC provou que tem a chave
      return this.#ouvinte.pronto(dados);
    }
    this.#ouvinte.mensagem(dados);
  }

  /** Uma de cada vez: o PC recusa mensagens fora de ordem. */
  enviar(dados) {
    const sessao = this.#sessao;
    this.#saida = this.#saida.then(async () => {
      const cifrada = await sessao.cifrar(dados);
      if (sessao === this.#sessao) this.#ws.send(cifrada);
    }).catch(() => this.fechar());
  }

  /** A ligacao ainda esta viva? (o Android congela a pagina e nem sempre avisa que ela caiu) */
  conferir() {
    if (this.#ws.readyState !== WebSocket.OPEN) return;
    clearTimeout(this.#vigia);
    this.#vigia = setTimeout(() => this.fechar(), ESPERA_PONG);
    this.#ws.send("ping");
  }

  fechar() {
    this.#acabou(false);
  }

  #acabou(recusado) {
    const ouvinte = this.#ouvinte;
    if (!ouvinte) return;
    this.#ouvinte = null;
    clearInterval(this.#pulso);
    clearTimeout(this.#vigia);
    this.#ws.close();
    ouvinte.fechou(recusado);
  }
}

/** Conclui o pareamento do QR code e guarda o par. Erros: "convite" (vencido ou usado), "rede", "pc". */
export async function parear(convite, nome) {
  const { passe, chave } = await derivar(convite.segredo);
  const dados = await new Promise((ok, falha) => {
    let novo = null;
    const prazo = setTimeout(() => terminar(erro("rede")), 20000);
    const terminar = (problema) => {
      clearTimeout(prazo);
      if (problema) falha(problema);
      else ok(novo);
      conexao.fechar();
    };
    const conexao = new Conexao({ ...convite, passe, chave }, {
      pc: (ligado) => { if (!ligado) terminar(erro("pc")); },
      pronto: () => conexao.enviar({ t: "parear", nome }),
      mensagem: (d) => {
        if (d.t === "pareado") {
          novo = d;
          conexao.enviar({ t: "recebi" });
        } else if (d.t === "feito" && novo) terminar();
      },
      fechou: (recusado) => terminar(erro(recusado ? "convite" : "rede")),
    });
  });
  const par = { url: convite.url, sala: convite.sala, id: dados.id, nome: dados.nome, ...(await derivar(dados.segredo)) };
  await gravarPar(par);
  return par;
}

/**
 * O computador pareado. `estado`: "sem" (nao pareado), "ligando", "fora" (PC desligado), "pronto"
 * ou "recusado" (este celular foi removido no PC).
 */
export class Computador {
  estado = "sem";
  #par = null;
  #conexao = null;
  #ligada = false;
  #diferenca = 0; // relogio do PC menos o do celular
  #tentativas = 0;
  #repetir;
  #aoMudar;
  #aoReceber;

  constructor(aoMudar, aoReceber) {
    this.#aoMudar = aoMudar;
    this.#aoReceber = aoReceber;
  }

  get pareado() {
    return Boolean(this.#par);
  }

  async carregar() {
    this.usar(await lerPar());
  }

  usar(par) {
    this.#soltar();
    this.#par = par || null;
    this.#definir(par ? "ligando" : "sem");
    if (this.#ligada) this.#abrir();
  }

  async esquecer() {
    this.usar(null);
    await apagarPar().catch(() => {});
  }

  /** So fica ligado enquanto o modo PC esta na tela. */
  ligar(sim) {
    this.#ligada = sim;
    if (!sim) return this.#soltar();
    if (this.#conexao) return this.#conexao.conferir();
    this.#abrir();
  }

  #definir(estado) {
    this.estado = estado;
    this.#aoMudar(estado);
  }

  #soltar() {
    clearTimeout(this.#repetir);
    const conexao = this.#conexao;
    this.#conexao = null;
    conexao?.fechar();
    if (this.#par && this.estado !== "recusado") this.estado = "ligando";
  }

  #abrir() {
    clearTimeout(this.#repetir);
    if (!this.#par || this.#conexao || this.estado === "recusado") return;
    if (this.estado !== "fora") this.#definir("ligando");
    const conexao = new Conexao(this.#par, {
      pc: (ligado) => this.#definir(ligado ? "ligando" : "fora"),
      pronto: ({ agora }) => {
        this.#diferenca = agora - Date.now();
        this.#tentativas = 0;
        conexao.enviar({ t: "pronto" });
        this.#definir("pronto");
      },
      mensagem: (dados) => this.#aoReceber(dados),
      fechou: (recusado) => {
        if (this.#conexao !== conexao) return;
        this.#conexao = null;
        if (recusado) return this.#definir("recusado");
        this.#definir("ligando");
        this.#repetir = setTimeout(() => this.#ligada && this.#abrir(), Math.min(1000 * 2 ** this.#tentativas, 30000));
        this.#tentativas += 1;
      },
    });
    this.#conexao = conexao;
  }

  /** Espera a ligacao ficar pronta (ex.: a tela acabou de acender). Erros: "sem", "fora", "recusado", "rede". */
  async esperar(prazo = 8000) {
    const limite = Date.now() + prazo;
    while (this.estado === "ligando" && Date.now() < limite) await new Promise((ok) => setTimeout(ok, 60));
    if (this.estado !== "pronto") throw erro(this.estado === "ligando" ? "rede" : this.estado);
  }

  comando(id, texto) {
    this.#conexao.enviar({ t: "cmd", id, texto, em: Date.now() + this.#diferenca });
  }

  responder(confirmacao, sim) {
    this.#conexao.enviar({ t: sim ? "confirmo" : "nego", id: confirmacao });
  }
}

/** Nome para reconhecer este aparelho na lista do computador. */
export async function nomeDoAparelho() {
  const { model } = (await navigator.userAgentData?.getHighEntropyValues?.(["model"]).catch(() => null)) || {};
  return model || (/Android/.test(navigator.userAgent) ? "Celular Android" : "Meu aparelho");
}
