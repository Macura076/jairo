// Funcoes puras de texto (portadas de cerebro/frases.py). Testadas em tests/.

export function limparParaFala(texto) {
  return texto
    .replace(/[\u2010-\u2012]/g, "-")
    .replace(/[\u00a0\u202f\u2009\u200a]/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/【[^】]*】|\[\d+(?:\s*[,\-\u2013]\s*\d+)*\]/g, "")
    .replace(/(?:https?:\/\/|www\.)\S*[^\s.,;:!?)\]]/g, " ")
    .replace(/^\s*(?:[-+\u2022]|\d+[.)])\s+/gm, "")
    .replace(/[*_`#~|<>]+/g, "")
    .replace(/[\p{So}\p{Sk}\p{Cs}\p{Co}\p{Cf}\ufe0f]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+([.,;:!?])/g, "$1");
}

/** Junta o texto que chega aos pedacos em trechos falaveis: o primeiro sai cedo, os outros maiores. */
export class Fragmentador {
  #buffer = "";
  #emitiu = false;

  alimentar(pedaco) {
    this.#buffer += pedaco;
    const saida = [];
    for (;;) {
      const minimo = this.#emitiu ? 120 : 40;
      let corte = 0;
      for (const achado of this.#buffer.matchAll(/[.!?\u2026]+(?=\s)|\n/g)) {
        const fim = achado.index + achado[0].length;
        if (this.#buffer.slice(0, fim).trim().length >= minimo) {
          corte = fim;
          break;
        }
      }
      if (!corte) return saida;
      const trecho = limparParaFala(this.#buffer.slice(0, corte));
      this.#buffer = this.#buffer.slice(corte);
      if (trecho) {
        this.#emitiu = true;
        saida.push(trecho);
      }
    }
  }

  finalizar() {
    const trecho = limparParaFala(this.#buffer);
    this.#buffer = "";
    return trecho;
  }
}

/** O Chrome do Android as vezes repete o texto acumulado em cada resultado; junta sem duplicar. */
export function juntarResultados(partes) {
  let total = "";
  for (const parte of partes) {
    const nova = parte.trim();
    if (!nova) continue;
    const [a, b] = [total.toLowerCase(), nova.toLowerCase()];
    if (b.startsWith(a)) total = nova;
    else if (!a.endsWith(b)) total = `${total} ${nova}`;
  }
  return total.trim();
}

const normalizar = (texto) =>
  texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

const PARAR = new Set(["para", "pare", "parar", "chega", "silencio", "cala a boca", "tchau", "ate mais", "pode parar", "encerrar", "encerrar conversa"]);
const NOVA = new Set(["nova conversa", "comecar de novo", "limpar conversa", "esquece tudo"]);

/** Frases que o app resolve sozinho, sem gastar a IA: "parar", "nova" ou null. */
export function comandoLocal(frase) {
  const cn = normalizar(frase).replace(/^(?:ei |oi )?jairo /, "").replace(/ jairo$/, "");
  if (PARAR.has(cn)) return "parar";
  if (NOVA.has(cn)) return "nova";
  return null;
}
