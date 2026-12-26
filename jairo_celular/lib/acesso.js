// Cada pessoa usa a propria chave do Groq. Ela fica num cookie HttpOnly do aparelho (o JavaScript
// da pagina nao consegue ler) e chega aqui a cada pedido. O servidor nao guarda nem registra a chave.
const COOKIE = "jairo_chave";
const VALIDADE = 180 * 24 * 3600; // segundos
const FORMATO = /^gsk_[A-Za-z0-9_-]{20,200}$/;

export function json(dados, status = 200, cabecalhos = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cabecalhos },
  });
}

/** A chave limpa, ou null se nao tiver cara de chave do Groq. */
export function lerFormato(texto) {
  const chave = typeof texto === "string" ? texto.trim() : "";
  return FORMATO.test(chave) ? chave : null;
}

export function chaveDoPedido(request) {
  const achado = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`));
  return achado ? lerFormato(achado[1]) : null;
}

const montar = (valor, idade) => `${COOKIE}=${valor}; Path=/api; Max-Age=${idade}; HttpOnly; Secure; SameSite=Strict`;
export const cookieDaChave = (chave) => montar(chave, VALIDADE);
export const cookieVazio = () => montar("", 0);

/** Recusa pedidos disparados por outros sites. */
export function mesmaOrigem(request) {
  const origem = request.headers.get("origin");
  if (!origem) return true;
  try {
    return new URL(origem).host === request.headers.get("host");
  } catch {
    return false;
  }
}

/** Resposta de recusa, ou null se pode seguir. */
export function barrar(request) {
  if (!mesmaOrigem(request)) return json({ erro: "origem" }, 403);
  if (!chaveDoPedido(request)) return json({ erro: "chave" }, 401);
  return null;
}
