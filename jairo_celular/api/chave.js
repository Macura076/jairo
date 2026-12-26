import { barrar, cookieDaChave, cookieVazio, json, lerFormato, mesmaOrigem } from "../lib/acesso.js";
import { conferirChave } from "../lib/groq.js";

/** O app pergunta se este aparelho ja tem uma chave. A chave em si nunca e devolvida. */
export function GET(request) {
  return barrar(request) ?? json({ ok: true });
}

/** Confere a chave no Groq e, se valer, guarda no cookie do aparelho. */
export async function POST(request) {
  if (!mesmaOrigem(request)) return json({ erro: "origem" }, 403);
  const corpo = await request.json().catch(() => null);
  const chave = lerFormato(corpo?.chave);
  if (!chave) return json({ erro: "formato" }, 400);
  try {
    await conferirChave(chave);
  } catch (erro) {
    if (erro.codigo === "chave") return json({ erro: "chave" }, 401);
    if (erro.codigo !== "limite") return json({ erro: "fora" }, 502); // limite: a chave existe, so esta sem cota
  }
  return json({ ok: true }, 200, { "Set-Cookie": cookieDaChave(chave) });
}

export function DELETE(request) {
  if (!mesmaOrigem(request)) return json({ erro: "origem" }, 403);
  return json({ ok: true }, 200, { "Set-Cookie": cookieVazio() });
}
