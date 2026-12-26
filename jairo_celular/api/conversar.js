import { barrar, chaveDoPedido, json } from "../lib/acesso.js";
import { buscaLigada, conversar } from "../lib/groq.js";
import { montarSistema } from "../lib/persona.js";

const MAX_CORPO = 80_000;
const MAX_TEXTO = 1500;
const MAX_MENSAGENS = 25; // 12 trocas + a pergunta nova

/** Valida o historico vindo do aparelho e converte para o formato da IA. Devolve null se for invalido. */
export function lerMensagens(corpo) {
  if (!Array.isArray(corpo?.mensagens)) return null;
  const mensagens = [];
  for (const m of corpo.mensagens.slice(-MAX_MENSAGENS)) {
    if (typeof m?.texto !== "string" || !["eu", "jairo"].includes(m.de)) return null;
    const texto = m.texto.trim().slice(0, MAX_TEXTO);
    if (texto) mensagens.push({ role: m.de === "eu" ? "user" : "assistant", content: texto });
  }
  return mensagens.at(-1)?.role === "user" ? mensagens : null;
}

/** Responde em linhas JSON: {"t": "pedaco"}..., terminando em {"fim": true} ou {"erro": "codigo"}. */
export async function POST(request) {
  const recusa = barrar(request);
  if (recusa) return recusa;
  const bruto = await request.text();
  if (bruto.length > MAX_CORPO) return json({ erro: "tamanho" }, 413);
  let corpo;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return json({ erro: "pedido" }, 400);
  }
  const mensagens = lerMensagens(corpo);
  if (!mensagens) return json({ erro: "pedido" }, 400);

  const sistema = montarSistema({
    fuso: typeof corpo.fuso === "string" ? corpo.fuso : "",
    cidade: typeof corpo.cidade === "string" ? corpo.cidade.replace(/\s+/g, " ").slice(0, 80) : "",
    busca: buscaLigada(),
  });
  const chave = chaveDoPedido(request);
  const cancelar = new AbortController();
  request.signal?.addEventListener("abort", () => cancelar.abort(), { once: true });
  const codificador = new TextEncoder();
  const fluxo = new ReadableStream({
    async start(saida) {
      const enviar = (dados) => {
        if (!cancelar.signal.aborted) saida.enqueue(codificador.encode(`${JSON.stringify(dados)}\n`));
      };
      try {
        for await (const t of conversar([{ role: "system", content: sistema }, ...mensagens], { chave, sinal: cancelar.signal })) {
          enviar({ t });
        }
        enviar({ fim: true });
      } catch (erro) {
        enviar({ erro: erro.codigo || "fora" });
      }
      try {
        saida.close();
      } catch {
        // o aparelho ja tinha desistido
      }
    },
    cancel() {
      cancelar.abort();
    },
  });
  return new Response(fluxo, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform" },
  });
}
