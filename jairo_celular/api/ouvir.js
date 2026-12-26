import { barrar, chaveDoPedido, json } from "../lib/acesso.js";
import { extensaoDoAudio, transcrever } from "../lib/groq.js";

const MAX_AUDIO = 3_500_000; // a Vercel recusa corpos acima de 4,5 MB

/** Reserva para quando o reconhecimento do navegador falha: recebe o audio e devolve o texto. */
export async function POST(request) {
  const recusa = barrar(request);
  if (recusa) return recusa;
  const tipo = request.headers.get("content-type") || "";
  if (!extensaoDoAudio(tipo)) return json({ erro: "formato" }, 415);
  if (Number(request.headers.get("content-length")) > MAX_AUDIO) return json({ erro: "tamanho" }, 413);
  const audio = await request.arrayBuffer();
  if (audio.byteLength > MAX_AUDIO) return json({ erro: "tamanho" }, 413);
  if (audio.byteLength < 500) return json({ texto: "" });
  try {
    return json({ texto: await transcrever(audio, tipo, chaveDoPedido(request)) });
  } catch (erro) {
    console.warn(`Transcricao: ${erro.codigo} (${erro.message})`);
    return json({ erro: erro.codigo || "fora" }, { limite: 429, chave: 401 }[erro.codigo] || 502);
  }
}
