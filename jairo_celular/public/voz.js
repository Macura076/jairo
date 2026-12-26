// Ouvir (navegador, com gravacao + Groq de reserva) e falar (voz do aparelho).
import { juntarResultados } from "./texto.js";

const Reconhecimento = window.SpeechRecognition || window.webkitSpeechRecognition;
const SILENCIO_FINAL = 1300; // ms calado para considerar que a frase acabou
const SEM_FALA = 8000;
const FALA_MAXIMA = 30000;

export const temReconhecimento = Boolean(Reconhecimento);
export const temGravacao = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export class ErroVoz extends Error {
  /** codigo: "permissao" | "microfone" | "servico" */
  constructor(codigo) {
    super(codigo);
    this.codigo = codigo;
  }
}

/*
 * As duas formas de ouvir devolvem { resultado, terminar, cancelar }:
 *   resultado: Promise com o que resolver a escuta (texto ou audio; vazio se ninguem falou)
 *   terminar(): fecha a frase agora; cancelar(): descarta.
 */

export function ouvirNavegador(aoParcial) {
  const rec = new Reconhecimento();
  rec.lang = "pt-BR";
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let texto = "";
  let erro = "";
  let vigia;
  let concluir;
  const resultado = new Promise((resolver, rejeitar) => {
    concluir = (codigo) => {
      clearTimeout(vigia);
      if (codigo) rejeitar(new ErroVoz(codigo));
      else resolver({ texto });
    };
  });
  // alguns aparelhos nunca disparam onend: nao deixa o app preso em "ouvindo"
  const vigiar = () => {
    clearTimeout(vigia);
    vigia = setTimeout(() => {
      rec.abort();
      concluir();
    }, 15000);
  };
  rec.onresult = (evento) => {
    texto = juntarResultados([...evento.results].map((r) => r[0].transcript));
    aoParcial(texto);
    vigiar();
  };
  rec.onerror = (evento) => {
    erro = evento.error;
  };
  rec.onend = () => {
    if (texto || ["", "no-speech", "aborted"].includes(erro)) concluir();
    else if (erro === "not-allowed") concluir("permissao");
    else if (erro === "audio-capture") concluir("microfone");
    else concluir("servico"); // network, service-not-allowed, language-not-supported...
  };
  vigiar();
  try {
    rec.start();
  } catch {
    concluir("servico");
  }
  return {
    resultado,
    terminar: () => rec.stop(),
    cancelar: () => {
      texto = "";
      rec.abort();
      concluir();
    },
  };
}

export function ouvirGravando(aoNivel) {
  let parar = () => {};
  let descartado = false;
  let encerrado = false;
  const encerrar = (descartar) => {
    encerrado = true;
    descartado ||= descartar;
    parar();
  };

  async function gravar() {
    let microfone;
    try {
      microfone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (erro) {
      throw new ErroVoz(erro.name === "NotAllowedError" ? "permissao" : "microfone");
    }
    const contexto = new AudioContext();
    let medidor;
    try {
      if (encerrado) return { audio: null };
      const analisador = contexto.createAnalyser();
      analisador.fftSize = 1024;
      contexto.createMediaStreamSource(microfone).connect(analisador);
      await contexto.resume();

      const tipo = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
      const gravador = new MediaRecorder(microfone, { ...(tipo ? { mimeType: tipo } : {}), audioBitsPerSecond: 32000 });
      const partes = [];
      gravador.ondataavailable = (e) => e.data.size && partes.push(e.data);
      const fim = new Promise((ok) => {
        gravador.onstop = ok;
      });
      parar = () => gravador.state !== "inactive" && gravador.stop();
      gravador.start();
      if (encerrado) parar();

      const amostras = new Float32Array(analisador.fftSize);
      const inicio = performance.now();
      let ruido = 0.01;
      let falou = 0; // quantas medicoes com voz
      let ultimaVoz = inicio;
      const medir = () => {
        analisador.getFloatTimeDomainData(amostras);
        const nivel = Math.sqrt(amostras.reduce((s, v) => s + v * v, 0) / amostras.length);
        const agora = performance.now();
        const temVoz = nivel > Math.max(0.015, ruido * 2.5);
        if (temVoz) {
          falou += 1;
          ultimaVoz = agora;
        } else {
          ruido = ruido * 0.95 + nivel * 0.05;
        }
        aoNivel(Math.min(1, nivel * 8));
        const calou = falou > 3 && agora - ultimaVoz > SILENCIO_FINAL;
        const nada = falou <= 3 && agora - inicio > SEM_FALA;
        if (nada) descartado = true; // o Whisper inventa frases quando recebe silencio
        if (calou || nada || agora - inicio > FALA_MAXIMA) parar();
      };
      // por tempo, e nao por quadro da tela: requestAnimationFrame para quando a tela nao e desenhada
      medidor = setInterval(medir, 50);
      await fim;
      if (descartado || !partes.length) return { audio: null };
      return { audio: new Blob(partes, { type: gravador.mimeType || tipo }) };
    } finally {
      clearInterval(medidor);
      aoNivel(0);
      microfone.getTracks().forEach((t) => t.stop());
      contexto.close();
    }
  }

  return { resultado: gravar(), terminar: () => encerrar(false), cancelar: () => encerrar(true) };
}

const sintese = window.speechSynthesis;
const emPortugues = (voz) => /^pt/i.test(voz.lang);
const doBrasil = (voz) => /^pt[-_]br/i.test(voz.lang); // o Android usa "pt_BR"

export function vozesDisponiveis() {
  const vozes = (sintese?.getVoices() || []).filter(emPortugues);
  const brasileiras = vozes.filter(doBrasil);
  return brasileiras.length ? brasileiras : vozes;
}

export function aoMudarVozes(funcao) {
  sintese?.addEventListener?.("voiceschanged", funcao);
}

/** Fila de fala. `vazia()` resolve quando tudo o que foi pedido terminou de ser falado. */
export class Falante {
  #fila = [];
  #atual = null;
  #vigia;
  #esperando = [];
  voz = "";
  velocidade = 1;

  /** O navegador so libera a fala depois de um toque; chamar dentro do clique. */
  destravar() {
    if (!sintese || this.#atual || this.#fila.length) return;
    const vazio = new SpeechSynthesisUtterance(" ");
    vazio.volume = 0;
    sintese.speak(vazio);
  }

  falar(texto) {
    if (!sintese || !texto) return;
    this.#fila.push(texto);
    if (!this.#atual) this.#proximo();
  }

  calar() {
    this.#fila = [];
    this.#atual = null;
    clearTimeout(this.#vigia);
    sintese?.cancel();
    this.#avisar();
  }

  vazia() {
    if (!this.#atual && !this.#fila.length) return Promise.resolve();
    return new Promise((ok) => this.#esperando.push(ok));
  }

  #avisar() {
    this.#esperando.splice(0).forEach((ok) => ok());
  }

  #proximo() {
    const texto = this.#fila.shift();
    if (!texto) {
      this.#atual = null;
      this.#avisar();
      return;
    }
    const fala = new SpeechSynthesisUtterance(texto);
    fala.lang = "pt-BR";
    fala.rate = this.velocidade;
    const voz = vozesDisponiveis().find((v) => v.voiceURI === this.voz) || vozesDisponiveis()[0];
    if (voz) fala.voice = voz;
    this.#atual = fala; // a referencia tambem evita que o Chrome descarte a fala no meio
    const seguir = () => {
      if (this.#atual !== fala) return;
      clearTimeout(this.#vigia);
      this.#proximo();
    };
    fala.onend = seguir;
    fala.onerror = seguir;
    // o Android as vezes nao avisa que terminou
    this.#vigia = setTimeout(() => {
      sintese.cancel();
      seguir();
    }, 5000 + (texto.length * 130) / this.velocidade);
    sintese.speak(fala);
  }
}
