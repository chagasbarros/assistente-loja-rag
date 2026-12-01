// Login sem senha em duas etapas: e-mail -> código de 6 dígitos -> painel.
import "./style.css";
import { $, ErroApi, postJson, usuarioLogado } from "./comum.js";

const formEmail = $<HTMLFormElement>("#form-email");
const formCodigo = $<HTMLFormElement>("#form-codigo");
const campoEmail = $<HTMLInputElement>("#email");
const campoCodigo = $<HTMLInputElement>("#codigo");
const avisoEmail = $<HTMLElement>("#aviso-email");
const avisoCodigo = $<HTMLElement>("#aviso-codigo");
const botaoEmail = $<HTMLButtonElement>("#enviar-email");
const botaoCodigo = $<HTMLButtonElement>("#enviar-codigo");
const botaoReenviar = $<HTMLButtonElement>("#reenviar");

let email = "";
let cronometro: number | undefined;

// Quem já está logado não precisa passar por aqui.
void usuarioLogado().then((logado) => {
  if (logado) location.replace("/app.html");
});

function mensagemDe(err: unknown): string {
  return err instanceof ErroApi ? err.message : "Algo deu errado. Tente novamente.";
}

// O servidor só aceita um código por minuto por e-mail: o botão de reenviar
// fica desligado com uma contagem regressiva para a pessoa saber quando pode.
function esperarParaReenviar(segundos = 60): void {
  window.clearInterval(cronometro);
  botaoReenviar.disabled = true;
  let restante = segundos;
  const atualizar = () => {
    botaoReenviar.textContent = restante > 0 ? `Reenviar código (${restante}s)` : "Reenviar código";
    if (restante <= 0) {
      botaoReenviar.disabled = false;
      window.clearInterval(cronometro);
    }
    restante--;
  };
  atualizar();
  cronometro = window.setInterval(atualizar, 1000);
}

async function pedirCodigo(): Promise<void> {
  await postJson("/api/auth/codigo", { email });
  $("#email-enviado").textContent = email; // textContent: o e-mail digitado nunca vira HTML
  formEmail.hidden = true;
  formCodigo.hidden = false;
  avisoCodigo.textContent = "";
  campoCodigo.value = "";
  campoCodigo.focus();
  esperarParaReenviar();
}

formEmail.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  email = campoEmail.value.trim().toLowerCase();
  if (!campoEmail.checkValidity() || email === "") {
    avisoEmail.textContent = "Informe um e-mail válido.";
    return;
  }
  avisoEmail.textContent = "";
  botaoEmail.disabled = true;
  botaoEmail.textContent = "Enviando…";
  try {
    await pedirCodigo();
  } catch (err) {
    avisoEmail.textContent = mensagemDe(err);
  } finally {
    botaoEmail.disabled = false;
    botaoEmail.textContent = "Receber código";
  }
});

formCodigo.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const codigo = campoCodigo.value.trim();
  if (!/^\d{6}$/.test(codigo)) {
    avisoCodigo.textContent = "O código tem 6 números.";
    return;
  }
  botaoCodigo.disabled = true;
  botaoCodigo.textContent = "Entrando…";
  try {
    // O servidor grava o cookie de sessão (httpOnly) na resposta.
    await postJson("/api/auth/entrar", { email, codigo });
    location.replace("/app.html");
  } catch (err) {
    avisoCodigo.textContent = mensagemDe(err);
    campoCodigo.select();
    botaoCodigo.disabled = false;
    botaoCodigo.textContent = "Entrar";
  }
});

// Só números no campo do código; com 6 dígitos, envia sozinho.
campoCodigo.addEventListener("input", () => {
  campoCodigo.value = campoCodigo.value.replace(/\D/g, "").slice(0, 6);
  avisoCodigo.textContent = "";
  if (campoCodigo.value.length === 6) formCodigo.requestSubmit();
});

botaoReenviar.addEventListener("click", async () => {
  botaoReenviar.disabled = true;
  try {
    await pedirCodigo();
    avisoCodigo.textContent = "Enviamos um novo código. O anterior deixou de valer.";
  } catch (err) {
    avisoCodigo.textContent = mensagemDe(err);
    botaoReenviar.disabled = false;
  }
});

$("#trocar-email").addEventListener("click", () => {
  window.clearInterval(cronometro);
  formCodigo.hidden = true;
  formEmail.hidden = false;
  campoEmail.focus();
});

campoEmail.focus();
