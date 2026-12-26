// Cliente do Groq: conversa com streaming (com modelo de reserva) e transcricao.
const URL_BASE = "https://api.groq.com/openai/v1";

export class ErroIA extends Error {
  /** codigo: "limite" | "tempo" | "chave" | "fora" */
  constructor(codigo, detalhe = "", status = 0) {
    super(detalhe || codigo);
    this.codigo = codigo;
    this.status = status;
  }
}

function erroHttp(status) {
  if (status === 429 || status === 413) return new ErroIA("limite", `HTTP ${status}`, status);
  if (status === 401) return new ErroIA("chave", `HTTP ${status}`, status);
  return new ErroIA("fora", `HTTP ${status}`, status);
}

export const buscaLigada = () => (process.env.JAIRO_IA_BUSCA || "true").trim().toLowerCase() === "true";

export function modelos() {
  const lista = [
    process.env.JAIRO_IA_MODEL || "openai/gpt-oss-120b",
    process.env.JAIRO_IA_MODEL2 || "openai/gpt-oss-20b",
  ];
  return [...new Set(lista.map((m) => m.trim()).filter(Boolean))];
}

async function* textoDoFluxo(corpo, aoReceber) {
  const decodificador = new TextDecoder();
  let resto = "";
  for await (const pedaco of corpo) {
    aoReceber();
    resto += decodificador.decode(pedaco, { stream: true });
    const linhas = resto.split("\n");
    resto = linhas.pop();
    for (const linha of linhas) {
      if (!linha.startsWith("data:")) continue;
      const dados = linha.slice(5).trim();
      if (dados === "[DONE]") return;
      let evento;
      try {
        evento = JSON.parse(dados);
      } catch {
        continue;
      }
      if (evento.error) throw new ErroIA(evento.error.code === "rate_limit_exceeded" ? "limite" : "fora", "erro no fluxo");
      const texto = evento.choices?.[0]?.delta?.content; // o raciocinio vem em outro campo e e ignorado
      if (texto) yield texto;
    }
  }
}

async function* umModelo(modelo, mensagens, { chave, busca, sinal, espera }) {
  const controle = new AbortController();
  let estourou = false;
  let relogio;
  const armar = () => {
    clearTimeout(relogio);
    relogio = setTimeout(() => {
      estourou = true;
      controle.abort();
    }, espera);
  };
  const desistir = () => controle.abort();
  if (sinal?.aborted) controle.abort();
  sinal?.addEventListener("abort", desistir, { once: true });
  armar();
  try {
    const resposta = await fetch(`${URL_BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      signal: controle.signal,
      body: JSON.stringify({
        model: modelo,
        messages: mensagens,
        stream: true,
        max_tokens: 1200, // inclui os tokens de raciocinio
        temperature: 0.6,
        reasoning_effort: "low",
        ...(busca ? { tools: [{ type: "browser_search" }] } : {}),
      }),
    });
    if (!resposta.ok) {
      await resposta.body?.cancel().catch(() => {});
      throw erroHttp(resposta.status);
    }
    let emitiu = false;
    for await (const texto of textoDoFluxo(resposta.body, armar)) {
      emitiu = true;
      yield texto;
    }
    if (!emitiu) throw new ErroIA("fora", "resposta vazia");
  } catch (erro) {
    if (erro instanceof ErroIA) throw erro;
    throw new ErroIA(estourou ? "tempo" : "fora", erro?.name || "falha de rede");
  } finally {
    clearTimeout(relogio);
    sinal?.removeEventListener("abort", desistir);
    controle.abort();
  }
}

/**
 * Gera os pedacos de texto da resposta. Falha antes do primeiro texto: tenta sem busca (se o
 * modelo recusou a ferramenta) e depois o modelo de reserva. Falha no meio: propaga, para nao
 * falar duas versoes da resposta.
 */
export async function* conversar(mensagens, { chave, busca = buscaLigada(), sinal, espera = busca ? 25000 : 10000 }) {
  let primeiroErro = null;
  for (const modelo of modelos()) {
    for (const comBusca of busca ? [true, false] : [false]) {
      let emitiu = false;
      try {
        for await (const texto of umModelo(modelo, mensagens, { chave, busca: comBusca, sinal, espera })) {
          emitiu = true;
          yield texto;
        }
        return;
      } catch (erro) {
        console.warn(`IA ${modelo}${comBusca ? " com busca" : ""}: ${erro.codigo} (${erro.message})`);
        if (emitiu || sinal?.aborted || erro.codigo === "chave") throw erro;
        primeiroErro ??= erro;
        const recusouBusca = comBusca && (erro.status === 400 || erro.status === 422);
        if (!recusouBusca) break;
      }
    }
  }
  throw primeiroErro ?? new ErroIA("fora", "nenhum modelo configurado");
}

const EXTENSOES = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav" };
export const extensaoDoAudio = (tipo) => EXTENSOES[(tipo || "").split(";")[0].trim().toLowerCase()] || null;

/** Lista os modelos so para saber se a chave vale. */
export async function conferirChave(chave) {
  let resposta;
  try {
    resposta = await fetch(`${URL_BASE}/models`, {
      headers: { Authorization: `Bearer ${chave}` },
      signal: AbortSignal.timeout(10000),
    });
  } catch (erro) {
    throw new ErroIA("fora", erro?.name);
  }
  await resposta.body?.cancel().catch(() => {});
  if (!resposta.ok) throw erroHttp(resposta.status);
}

export async function transcrever(audio, tipo, chave) {
  const formulario = new FormData();
  formulario.append("file", new Blob([audio], { type: tipo }), `fala.${extensaoDoAudio(tipo)}`);
  formulario.append("model", "whisper-large-v3-turbo");
  formulario.append("language", "pt");
  formulario.append("temperature", "0");
  formulario.append("prompt", "Conversa com o assistente Jairo. Genshin Impact, Valorant, Roblox, YouTube, WhatsApp.");
  let resposta;
  try {
    resposta = await fetch(`${URL_BASE}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${chave}` },
      body: formulario,
      signal: AbortSignal.timeout(20000),
    });
  } catch (erro) {
    throw new ErroIA(erro?.name === "TimeoutError" ? "tempo" : "fora", erro?.name);
  }
  if (!resposta.ok) throw erroHttp(resposta.status);
  return String((await resposta.json()).text || "").trim();
}
