// Cifra ponta a ponta com o PC (o par deste arquivo e remoto/cifra.py, no Jairo do computador).
// Chaves novas a cada conexao, uma por sentido; o contador e o IV e sobe de um em um, entao
// mensagem repetida, fora de ordem ou de outra conexao nao abre.

const texto = new TextEncoder();
const AAD = texto.encode("jairo-remoto/1");
const algoritmo = { name: "AES-GCM", length: 256 };

export const b64 = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
export const deB64 = (s) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

const hkdf = (sal, info) => ({ name: "HKDF", hash: "SHA-256", salt: sal, info: texto.encode(info) });

/**
 * Do segredo saem o passe (o carteiro confere) e a chave (o carteiro nunca ve). A chave volta como
 * CryptoKey nao extraivel: da para guardar e usar, mas nem esta pagina consegue ler o valor dela.
 */
export async function derivar(segredo) {
  const bruto = await crypto.subtle.importKey("raw", deB64(segredo), "HKDF", false, ["deriveBits"]);
  const vazio = new Uint8Array(32);
  const passe = await crypto.subtle.deriveBits(hkdf(vazio, "jairo/passe"), bruto, 256);
  const chave = await crypto.subtle.deriveBits(hkdf(vazio, "jairo/chave"), bruto, 256);
  return { passe: b64(passe), chave: await crypto.subtle.importKey("raw", chave, "HKDF", false, ["deriveKey"]) };
}

function iv(contador) {
  const bytes = new Uint8Array(12);
  new DataView(bytes.buffer).setBigUint64(4, BigInt(contador));
  return bytes;
}

export class Sessao {
  #chave;
  #id;
  #meu = crypto.getRandomValues(new Uint8Array(32));
  #cifrar;
  #abrir;
  #enviadas = 0;
  #recebidas = 0;

  constructor(chave, id) {
    this.#chave = chave;
    this.#id = id;
  }

  get ola() {
    return b64(this.#meu);
  }

  /** Recebe o numero aleatorio do PC e cria as chaves desta conexao. */
  async combinar(olaDoPc) {
    const dele = deB64(olaDoPc);
    if (dele.length !== 32) throw new Error("cifra");
    const sal = new Uint8Array([...this.#meu, ...dele]);
    const derivada = (sentido, uso) => crypto.subtle.deriveKey(hkdf(sal, `jairo/${sentido}/${this.#id}`), this.#chave, algoritmo, false, [uso]);
    [this.#cifrar, this.#abrir] = await Promise.all([derivada("celular-pc", "encrypt"), derivada("pc-celular", "decrypt")]);
  }

  async cifrar(dados) {
    const n = (this.#enviadas += 1);
    const x = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv(n), additionalData: AAD }, this.#cifrar, texto.encode(JSON.stringify(dados)));
    return JSON.stringify({ n, x: b64(x) });
  }

  async abrir({ n, x }) {
    if (n !== this.#recebidas + 1) throw new Error("cifra");
    this.#recebidas = n;
    const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv(n), additionalData: AAD }, this.#abrir, deB64(x));
    return JSON.parse(new TextDecoder().decode(claro));
  }
}
