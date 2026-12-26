import { comandoLocal, Fragmentador, limparParaFala } from "./texto.js";
import {
  aoMudarVozes, Falante, ouvirGravando, ouvirNavegador, temGravacao, temReconhecimento, vozesDisponiveis,
} from "./voz.js";
import { Computador, lerConvite, nomeDoAparelho, parear } from "./pc.js";

const $ = (id) => document.getElementById(id);
const MAX_TROCAS = 12;
const VALIDADE = 10 * 60 * 1000;

const ROTULOS = {
  pronto: "Toque para falar",
  ouvindo: "Ouvindo…",
  transcrevendo: "Entendendo…",
  pensando: "Pensando…",
  falando: "Falando… toque para interromper",
};
const ERROS = {
  limite: "O limite de uso da sua chave do Groq acabou por agora. Tente de novo daqui a pouco.",
  tempo: "A IA demorou demais para responder. Tente de novo.",
  rede: "Estou sem internet. Confira a conexão e tente de novo.",
  permissao: "O microfone está bloqueado. Libere o microfone para o Jairo nas permissões do site ou do aplicativo e tente de novo.",
  microfone: "Não consegui usar o microfone. Veja se outro aplicativo está usando.",
  servico: "O reconhecimento de voz não funcionou neste navegador. Você pode digitar.",
  fora: "Não consegui falar com a IA agora. Tente de novo.",
};
const ERROS_PC = {
  sem: "Este celular ainda não está conectado a um computador.",
  fora: "O computador não está disponível. Confira se ele está ligado, com internet e com o Jairo aberto.",
  recusado: "Este celular foi desconectado no computador. Leia o QR code de novo para voltar a usar.",
  rede: "Não consegui chegar ao computador. Confira a internet do celular e tente de novo.",
  tempo: "O computador demorou demais para responder. O comando pode ter sido feito mesmo assim.",
};
const COMO_CONECTAR = "Para conectar: no computador, abra o Jairo, entre em Celular e clique em Adicionar celular. Depois, leia o QR code com a câmera deste celular.";

// ------------------------------------------------------------ dados guardados no aparelho
function ler(nome, padrao) {
  try {
    return { ...padrao, ...JSON.parse(localStorage.getItem(nome)) };
  } catch {
    return { ...padrao };
  }
}
function gravar(nome, valor) {
  try {
    localStorage.setItem(nome, JSON.stringify(valor));
  } catch {
    // armazenamento cheio ou bloqueado: segue so na memoria
  }
}
const ajustes = ler("jairo_ajustes", { conversa: true, falar: true, voz: "", velocidade: 1, ouvido: "auto", cidade: "", modo: "celular" });
let sessao = ler("jairo_conversa", { trocas: [], ultima: 0 });
if (!Array.isArray(sessao.trocas)) sessao = { trocas: [], ultima: 0 };

function expirar() {
  if (sessao.trocas.length && Date.now() - sessao.ultima > VALIDADE) {
    sessao = { trocas: [], ultima: 0 };
    gravar("jairo_conversa", sessao);
  }
}

// ------------------------------------------------------------ tela
const falante = new Falante();
let estado = "pronto";
let vez = 0; // cada acao nova invalida as anteriores
let escuta = null;
let pedido = null;
let silencios = 0;
let navegadorFalhou = false;

function mudar(novo) {
  estado = novo;
  document.body.dataset.estado = novo;
  $("status").textContent = ROTULOS[novo];
  $("falar").setAttribute("aria-label", novo === "ouvindo" ? "Enviar o que eu disse" : novo === "pronto" ? "Falar com o Jairo" : "Interromper e falar");
  manterTelaAcesa(novo !== "pronto");
}

const noPc = () => ajustes.modo === "pc";

function balao(tipo, texto = "", lista = noPc() ? "mensagens-pc" : "mensagens") {
  const p = document.createElement("p");
  p.className = `balao ${tipo}`;
  p.textContent = texto;
  $(lista).append(p);
  mostrarVazio();
  rolar();
  return p;
}
function mostrarVazio() {
  $("vazio").hidden = noPc() || $("mensagens").childElementCount > 0;
  $("vazio-pc").hidden = !noPc() || $("mensagens-pc").childElementCount > 0;
}
const rolar = () => $("conversa").scrollTo({ top: $("conversa").scrollHeight });
window.addEventListener("resize", rolar); // teclado abriu ou fechou

function mostrarErroPc(codigo) {
  balao("erro", ERROS_PC[codigo] || ERROS_PC.rede);
  mudar("pronto");
}
function mostrarErro(codigo) {
  if (codigo === "chave") return pedirChave("recusada");
  balao("erro", ERROS[codigo] || ERROS.fora);
  mudar("pronto");
}

let trava = null;
async function manterTelaAcesa(sim) {
  try {
    if (sim && !trava && document.visibilityState === "visible") {
      trava = await navigator.wakeLock?.request("screen");
      trava?.addEventListener("release", () => { trava = null; });
    } else if (!sim) {
      await trava?.release();
    }
  } catch {
    // sem permissao ou bateria fraca: a tela so apaga no tempo normal
  }
}

// ------------------------------------------------------------ conversa
/** Interrompe tudo o que estiver acontecendo e devolve o numero da nova vez. */
function interromper() {
  vez += 1;
  escuta?.cancelar();
  escuta = null;
  pedido?.abort();
  pedido = null;
  pedidoPc?.largar();
  falante.calar();
  $("parcial").textContent = "";
  return vez;
}

const usarGroq = () => temGravacao && (ajustes.ouvido === "groq" || navegadorFalhou || !temReconhecimento);

async function ouvir() {
  const minha = interromper();
  if (!usarGroq() && !temReconhecimento) return mostrarErro("servico");
  mudar("ouvindo");
  const gravando = usarGroq();
  try {
    escuta = gravando
      ? ouvirGravando((n) => document.body.style.setProperty("--nivel", n.toFixed(3)))
      : ouvirNavegador((t) => { if (minha === vez) $("parcial").textContent = t; });
    let { texto = "", audio } = await escuta.resultado;
    if (minha !== vez) return;
    escuta = null;
    if (audio) {
      mudar("transcrevendo");
      texto = await transcrever(audio);
      if (minha !== vez) return;
    }
    $("parcial").textContent = "";
    if (texto) {
      silencios = 0;
      return perguntar(texto, true);
    }
    silencios += 1;
    if (ajustes.conversa && silencios < 2) return ouvir();
    silencios = 0;
    mudar("pronto");
  } catch (erro) {
    if (minha !== vez) return;
    escuta = null;
    if (erro.codigo === "servico" && !gravando && temGravacao) {
      navegadorFalhou = true; // desta vez em diante, grava e transcreve no Groq
      return ouvir();
    }
    mostrarErro(erro.codigo || "fora");
  }
}

async function chamar(caminho, opcoes) {
  let resposta;
  try {
    resposta = await fetch(caminho, opcoes);
  } catch (erro) {
    if (erro.name === "AbortError") throw erro;
    throw Object.assign(new Error("rede"), { codigo: "rede" });
  }
  if (resposta.ok) return resposta;
  const { erro } = await resposta.json().catch(() => ({}));
  throw Object.assign(new Error(erro), { codigo: erro || "fora" });
}

async function transcrever(audio) {
  const resposta = await chamar("/api/ouvir", { method: "POST", headers: { "Content-Type": audio.type }, body: audio });
  return (await resposta.json()).texto;
}

async function* linhas(corpo) {
  const leitor = corpo.pipeThrough(new TextDecoderStream()).getReader();
  let resto = "";
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) return;
    resto += value;
    const partes = resto.split("\n");
    resto = partes.pop();
    for (const parte of partes) if (parte) yield JSON.parse(parte);
  }
}

async function perguntar(texto, porVoz) {
  const minha = interromper();
  const local = comandoLocal(texto);
  if (local === "parar") return mudar("pronto");
  if (local === "nova") return novaConversa();
  if (noPc()) return pedirAoPc(texto, porVoz, minha);

  expirar();
  balao("eu", texto);
  mudar("pensando");
  const controle = new AbortController();
  pedido = controle;
  const mensagens = sessao.trocas.flatMap(([eu, jairo]) => [{ de: "eu", texto: eu }, { de: "jairo", texto: jairo }]);
  const fragmentos = new Fragmentador();
  const dizer = (trecho) => {
    if (!trecho || !ajustes.falar) return;
    mudar("falando");
    falante.falar(trecho);
  };
  let recebido = "";
  let resposta = null;
  let falha = null;
  try {
    const { body } = await chamar("/api/conversar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controle.signal,
      body: JSON.stringify({
        mensagens: [...mensagens, { de: "eu", texto }],
        cidade: ajustes.cidade,
        fuso: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    });
    let terminou = false;
    for await (const linha of linhas(body)) {
      if (minha !== vez) break;
      if (linha.erro) throw Object.assign(new Error(linha.erro), { codigo: linha.erro });
      if (linha.fim) terminou = true;
      if (!linha.t) continue;
      recebido += linha.t;
      resposta ??= balao("jairo");
      resposta.textContent = limparParaFala(recebido);
      rolar();
      fragmentos.alimentar(linha.t).forEach(dizer);
    }
    if (minha === vez && !terminou) falha = "rede";
  } catch (erro) {
    if (minha === vez) falha = erro.codigo || "rede";
  }
  const final = limparParaFala(recebido);
  if (final) guardar(texto, final); // tambem quando foi interrompido no meio
  if (minha !== vez) return;
  pedido = null;
  dizer(fragmentos.finalizar());
  await falante.vazia();
  if (minha !== vez) return;
  if (falha) return mostrarErro(falha);
  if (porVoz && ajustes.conversa && document.visibilityState === "visible") return ouvir();
  mudar("pronto");
}

function guardar(pergunta, resposta) {
  sessao.trocas = [...sessao.trocas, [pergunta, resposta]].slice(-MAX_TROCAS);
  sessao.ultima = Date.now();
  gravar("jairo_conversa", sessao);
}

function novaConversa() {
  interromper();
  if (noPc()) {
    $("mensagens-pc").replaceChildren();
    mostrarVazio();
    return mudar("pronto");
  }
  sessao = { trocas: [], ultima: 0 };
  gravar("jairo_conversa", sessao);
  $("mensagens").replaceChildren();
  mostrarVazio();
  mudar("pronto");
}

// ------------------------------------------------------------ computador
const computador = new Computador(mostrarPc, receberDoPc);
const DEMORA_PC = 60000;
let pedidoPc = null; // o comando (ou confirmacao) que esta esperando resposta
let cartao = null; // o pedido de confirmacao que esta na tela
const largados = new Set(); // a pessoa interrompeu: a resposta ainda aparece, mas nao e falada

function mostrarPc(estado) {
  document.body.dataset.pc = estado;
  $("ajuste-pc").hidden = !computador.pareado;
  $("vazio-pc").textContent = {
    sem: COMO_CONECTAR,
    ligando: "Procurando o seu computador…",
    pronto: "Diga o que o computador deve fazer. Por exemplo: “abrir o Spotify” ou “aumentar o volume”.",
  }[estado] || ERROS_PC[estado];
}

function acompanhar(id, porVoz, minha) {
  let vigia;
  const pedidoAtual = {
    id, porVoz, minha, resposta: null,
    vigiar() {
      clearTimeout(vigia);
      vigia = setTimeout(() => {
        if (pedidoPc !== pedidoAtual) return;
        pedidoAtual.largar();
        mostrarErroPc("tempo");
      }, DEMORA_PC);
    },
    largar() {
      clearTimeout(vigia);
      largados.add(id);
      if (pedidoPc === pedidoAtual) pedidoPc = null;
    },
  };
  pedidoAtual.vigiar();
  pedidoPc = pedidoAtual;
}

async function pedirAoPc(texto, porVoz, minha) {
  cartao?.fechar(); // um pedido novo descarta o que esperava confirmacao (o PC faz o mesmo)
  balao("eu", texto);
  mudar("pensando");
  computador.ligar(true);
  try {
    await computador.esperar();
  } catch (erro) {
    if (minha === vez) mostrarErroPc(erro.codigo);
    return;
  }
  if (minha !== vez) return;
  const id = crypto.randomUUID();
  acompanhar(id, porVoz, minha);
  computador.comando(id, texto.slice(0, 500));
}

function receberDoPc(dados) {
  const atual = pedidoPc?.id === dados.id ? pedidoPc : null;
  atual?.vigiar();
  if (dados.t === "fala") {
    if (atual?.resposta) atual.resposta.textContent += ` ${dados.texto}`;
    else {
      const novo = balao("jairo", dados.texto, "mensagens-pc");
      if (atual) atual.resposta = novo;
    }
    rolar();
    const calado = largados.has(dados.id) || !ajustes.falar || !noPc() || estado === "ouvindo" || estado === "transcrevendo";
    if (calado) return;
    if (atual) mudar("falando");
    falante.falar(limparParaFala(dados.texto));
  } else if (dados.t === "confirmar") {
    pedirConfirmacao(dados, atual);
  } else if (dados.t === "fim" && atual && !dados.pensando) {
    terminarPedidoPc(atual);
  }
}

async function terminarPedidoPc(atual) {
  atual.largar();
  await falante.vazia();
  if (atual.minha !== vez) return;
  // com um cartao na tela espera o toque: o microfone aberto poderia ouvir a propria pergunta
  if (atual.porVoz && !cartao && ajustes.conversa && document.visibilityState === "visible") return ouvir();
  mudar("pronto");
}

function pedirConfirmacao({ confirmacao, texto, validade }, atual) {
  cartao?.fechar();
  const caixa = document.createElement("div");
  caixa.className = "confirmar";
  caixa.setAttribute("role", "group");
  const pergunta = document.createElement("p");
  pergunta.textContent = texto;
  const nao = Object.assign(document.createElement("button"), { type: "button", textContent: "Cancelar" });
  const sim = Object.assign(document.createElement("button"), { type: "button", textContent: "Confirmar", className: "botao-ouro" });
  const botoes = document.createElement("div");
  botoes.append(nao, sim);
  const tempo = document.createElement("p");
  caixa.append(pergunta, botoes, tempo);
  $("mensagens-pc").append(caixa);
  mostrarVazio();

  const ate = Date.now() + validade * 1000;
  const contar = () => {
    const falta = Math.ceil((ate - Date.now()) / 1000);
    if (falta > 0) tempo.textContent = `Vale por ${falta} s`;
    else este.fechar("O tempo para confirmar acabou.");
  };
  const relogio = setInterval(contar, 500);
  const este = {
    fechar(motivo = "Não confirmado.") {
      clearInterval(relogio);
      botoes.remove();
      tempo.textContent = motivo;
      if (cartao === este) cartao = null;
    },
  };
  const responder = async (resposta) => {
    falante.destravar();
    const minha = interromper();
    este.fechar(resposta ? "Confirmado." : "Cancelado.");
    mudar("pensando");
    computador.ligar(true);
    try {
      await computador.esperar();
    } catch (erro) {
      return minha === vez && mostrarErroPc(erro.codigo);
    }
    if (minha !== vez) return;
    acompanhar(confirmacao, atual?.porVoz ?? false, minha);
    computador.responder(confirmacao, resposta);
  };
  sim.addEventListener("click", () => responder(true));
  nao.addEventListener("click", () => responder(false));
  cartao = este;
  contar();
  rolar();
  if (ajustes.falar && atual) {
    mudar("falando");
    falante.falar(`${limparParaFala(texto)} Toque em confirmar.`);
  }
}

function usarModo(modo) {
  interromper();
  mudar("pronto");
  ajustes.modo = modo;
  gravar("jairo_ajustes", ajustes);
  $("modo-celular").setAttribute("aria-pressed", String(modo === "celular"));
  $("modo-pc").setAttribute("aria-pressed", String(modo === "pc"));
  $("mensagens").hidden = modo === "pc";
  $("mensagens-pc").hidden = modo !== "pc";
  $("nova").textContent = modo === "pc" ? "Limpar" : "Nova conversa";
  $("texto").placeholder = modo === "pc" ? "Ou digite o comando" : "Ou digite aqui";
  computador.ligar(modo === "pc");
  mostrarVazio();
  rolar();
}
$("modo-celular").addEventListener("click", () => usarModo("celular"));
$("modo-pc").addEventListener("click", () => usarModo("pc"));

const ERROS_CONECTAR = {
  convite: "Este código venceu ou já foi usado. Gere outro no computador e leia de novo.",
  pc: "O computador saiu do ar. Confira se o Jairo está aberto e gere outro código.",
  rede: "Não consegui chegar ao computador. Confira a internet do celular e tente de novo.",
};
let convite = null;
function conferirConvite() {
  if (!location.hash.startsWith("#parear=")) return;
  convite = lerConvite(location.hash);
  history.replaceState(null, "", "/"); // o codigo e um segredo: nao fica no endereco nem no historico
  $("erro-conectar").textContent = convite ? "" : ERROS_CONECTAR.convite;
  $("confirmar-conectar").disabled = !convite;
  nomeDoAparelho().then((nome) => { $("nome-aparelho").value ||= nome; });
  if (!$("conectar").open) $("conectar").showModal();
}
$("form-conectar").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const botao = $("confirmar-conectar");
  botao.disabled = true;
  botao.textContent = "Conectando…";
  $("erro-conectar").textContent = "";
  try {
    const par = await parear(convite, $("nome-aparelho").value.trim());
    computador.usar(par);
    $("conectar").close();
    usarModo("pc");
    balao("jairo", "Pronto, este celular está conectado ao computador.");
  } catch (erro) {
    $("erro-conectar").textContent = ERROS_CONECTAR[erro.codigo] || ERROS_CONECTAR.rede;
  }
  botao.disabled = false;
  botao.textContent = "Conectar";
});
$("cancelar-conectar").addEventListener("click", () => $("conectar").close());
$("conectar").addEventListener("close", () => { convite = null; });
window.addEventListener("hashchange", conferirConvite);
$("esquecer-pc").addEventListener("click", async () => {
  $("ajustes").close();
  await computador.esquecer();
  usarModo("celular");
  $("mensagens-pc").replaceChildren();
});

// ------------------------------------------------------------ chave do Groq
const ERROS_CHAVE = {
  vazia: "Cole a sua chave do Groq para continuar.",
  formato: "Isso não parece uma chave do Groq. Ela começa com gsk_ e precisa ser copiada inteira.",
  chave: "O Groq não aceitou essa chave. Confira se copiou inteira ou crie outra.",
  recusada: "O Groq deixou de aceitar a sua chave. Cole uma nova para continuar.",
  rede: "Sem internet. Confira a conexão e tente de novo.",
  fora: "Não consegui conferir a chave agora. Tente de novo daqui a pouco.",
};

function pedirChave(motivo = "") {
  interromper();
  mudar("pronto");
  $("app").hidden = true;
  $("entrada").hidden = false;
  $("erro-chave").textContent = ERROS_CHAVE[motivo] || "";
}
function abrirApp() {
  $("entrada").hidden = true;
  $("app").hidden = false;
  rolar();
}
function mostrarChave(sim) {
  $("chave").type = sim ? "text" : "password";
  $("ver-chave").textContent = sim ? "Ocultar" : "Mostrar";
  $("ver-chave").setAttribute("aria-pressed", String(sim));
}
$("ver-chave").addEventListener("click", () => mostrarChave($("chave").type === "password"));

$("form-chave").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const chave = $("chave").value.trim();
  const botao = $("salvar-chave");
  if (!chave) {
    $("erro-chave").textContent = ERROS_CHAVE.vazia;
    $("chave").focus();
    return;
  }
  botao.disabled = true;
  botao.textContent = "Conferindo…";
  $("erro-chave").textContent = "";
  try {
    const r = await fetch("/api/chave", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chave }),
    });
    if (r.ok) {
      $("chave").value = ""; // daqui em diante ela so existe no cookie, fora do alcance da pagina
      mostrarChave(false);
      abrirApp();
    } else {
      const { erro } = await r.json().catch(() => ({}));
      $("erro-chave").textContent = ERROS_CHAVE[erro] || ERROS_CHAVE.fora;
    }
  } catch {
    $("erro-chave").textContent = ERROS_CHAVE.rede;
  }
  botao.disabled = false;
  botao.textContent = "Começar a conversar";
});

// ------------------------------------------------------------ controles
$("falar").addEventListener("click", () => {
  falante.destravar();
  silencios = 0;
  if (estado === "ouvindo") escuta?.terminar();
  else ouvir();
});

$("form-texto").addEventListener("submit", (evento) => {
  evento.preventDefault();
  const texto = $("texto").value.trim();
  if (!texto) return;
  $("texto").value = "";
  falante.destravar();
  perguntar(texto, false);
});

$("parar").addEventListener("click", () => {
  interromper();
  mudar("pronto");
});
$("nova").addEventListener("click", novaConversa);

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && estado === "ouvindo") {
    interromper();
    mudar("pronto");
  }
  // com a tela apagada o Android congela a ligacao: ao voltar, confere na hora
  if (document.visibilityState === "visible" && noPc()) computador.ligar(true);
});

// ------------------------------------------------------------ ajustes
function listarVozes() {
  const vozes = vozesDisponiveis();
  $("voz").replaceChildren(...(vozes.length
    ? vozes.map((v, i) => new Option(`${i + 1}. ${v.name}`, v.voiceURI))
    : [new Option("Voz padrão do aparelho", "")]));
  if (vozes.some((v) => v.voiceURI === ajustes.voz)) $("voz").value = ajustes.voz;
}
function aplicarAjustes() {
  falante.voz = ajustes.voz;
  falante.velocidade = Number(ajustes.velocidade) || 1;
  gravar("jairo_ajustes", ajustes);
}
$("abrir-ajustes").addEventListener("click", () => {
  listarVozes();
  $("ajustes").showModal();
});
$("fechar-ajustes").addEventListener("click", () => $("ajustes").close());
for (const nome of ["conversa", "falar-respostas"]) {
  const chave = nome === "conversa" ? "conversa" : "falar";
  const caixa = $(`ajuste-${nome}`);
  caixa.checked = ajustes[chave];
  caixa.addEventListener("change", () => {
    ajustes[chave] = caixa.checked;
    aplicarAjustes();
  });
}
for (const nome of ["voz", "velocidade", "ouvido", "cidade"]) {
  $(nome).addEventListener("change", () => {
    ajustes[nome] = $(nome).value.trim();
    aplicarAjustes();
  });
}
$("velocidade").value = String(ajustes.velocidade);
$("ouvido").value = ajustes.ouvido;
$("cidade").value = ajustes.cidade;
$("testar-voz").addEventListener("click", () => {
  interromper();
  mudar("pronto");
  falante.falar("Oi, eu sou o Jairo. Minha voz está boa assim?");
});
$("sair").addEventListener("click", async () => {
  $("ajustes").close();
  const removida = await fetch("/api/chave", { method: "DELETE" }).then((r) => r.ok, () => false);
  if (!removida) return balao("erro", "Não consegui remover a chave. Confira a internet e tente de novo.");
  await computador.esquecer(); // quem ficar com o aparelho tambem nao pode mandar no computador
  $("mensagens-pc").replaceChildren();
  usarModo("celular");
  novaConversa(); // a conversa e a cidade saem junto, para nao ficar para a proxima pessoa
  ajustes.cidade = $("cidade").value = "";
  aplicarAjustes();
  pedirChave();
});
aoMudarVozes(listarVozes);
listarVozes();
aplicarAjustes();

// ------------------------------------------------------------ inicio
expirar();
for (const [eu, jairo] of sessao.trocas) {
  balao("eu", eu, "mensagens");
  balao("jairo", jairo, "mensagens");
}
await computador.carregar();
usarModo(noPc() ? "pc" : "celular");
conferirConvite();
fetch("/api/chave")
  .then((r) => (r.status === 401 ? pedirChave() : abrirApp()))
  .catch(abrirApp); // sem internet: abre, e o erro aparece ao perguntar
