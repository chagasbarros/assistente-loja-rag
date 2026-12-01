// Painel do lojista: conversas (com histórico) e documentos da conta.
import "./style.css";
import {
  $,
  ErroApi,
  adicionarBalao,
  api,
  el,
  ligarCampoPergunta,
  mostrarErro,
  mostrarResposta,
  ocupado,
  postJson,
  usuarioLogado,
  type Answer,
  type Fonte,
} from "./comum.js";

// ---------- Tipos do contrato da API (espelham o backend) ----------

interface ConversaResumo {
  id: string;
  titulo: string;
}

interface Mensagem {
  papel: "usuario" | "assistente";
  texto: string;
  fontes: Fonte[] | null;
}

interface RespostaPerguntar extends Answer {
  conversaId: string;
  pergunta: string; // já mascarada: é o texto que ficou salvo
}

type Status = "pendente" | "processando" | "pronto" | "erro";

interface Arquivo {
  id: string;
  nome: string;
  tamanho: number;
  status: Status;
  erro: string | null;
  chunks: number;
}

interface Limites {
  extensoes: string[];
  bytesPorArquivo: number;
  arquivosPorConta: number;
  bytesPorConta: number;
}

interface RespostaArquivos {
  arquivos: Arquivo[];
  uso: { arquivos: number; bytes: number };
  limites: Limites;
}

// ---------- Elementos ----------

const vistaChat = $<HTMLElement>("#vista-chat");
const vistaDocumentos = $<HTMLElement>("#vista-documentos");
const mensagens = $<HTMLElement>("#mensagens");
const campo = $<HTMLTextAreaElement>("#pergunta");
const botaoEnviar = $<HTMLButtonElement>("#enviar");
const listaConversas = $<HTMLUListElement>("#lista-conversas");
const listaArquivos = $<HTMLUListElement>("#lista-arquivos");
const avisosEnvio = $<HTMLUListElement>("#avisos-envio");
const botaoDocumentos = $<HTMLButtonElement>("#ver-documentos");

// ---------- Estado ----------

let conversaAtual: string | null = null; // null = conversa nova, ainda não salva
let limites: Limites | null = null;
let temDocumentoPronto = false;
let timerArquivos: number | undefined;

// ---------- Utilitários ----------

// Sessão expirada em qualquer chamada: volta para o login.
function tratarErro(err: unknown): string {
  if (err instanceof ErroApi && err.status === 401) {
    location.replace("/entrar.html");
  }
  return err instanceof ErroApi ? err.message : "Algo deu errado. Tente novamente.";
}

function formatarBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

// Botões de apagar pedem confirmação no próprio botão (1º clique arma,
// 2º clique apaga), sem janela de confirm() do navegador.
function botaoApagar(rotulo: string, acao: () => Promise<void>): HTMLButtonElement {
  const botao = el("button", "botao-icone", "Apagar");
  botao.type = "button";
  botao.setAttribute("aria-label", `Apagar ${rotulo}`);
  let armado = false;
  let timer: number | undefined;
  botao.addEventListener("click", async (evento) => {
    evento.stopPropagation(); // não abre a conversa ao clicar em apagar
    if (!armado) {
      armado = true;
      botao.textContent = "Confirmar?";
      botao.classList.add("perigo");
      timer = window.setTimeout(() => {
        armado = false;
        botao.textContent = "Apagar";
        botao.classList.remove("perigo");
      }, 3000);
      return;
    }
    window.clearTimeout(timer);
    botao.disabled = true;
    await acao();
  });
  return botao;
}

function mostrarVista(vista: "chat" | "documentos"): void {
  vistaChat.hidden = vista !== "chat";
  vistaDocumentos.hidden = vista !== "documentos";
  botaoDocumentos.classList.toggle("ativo", vista === "documentos");
  if (vista === "chat") campo.focus();
}

// ---------- Conversas ----------

async function carregarConversas(): Promise<void> {
  try {
    const { conversas } = await api<{ conversas: ConversaResumo[] }>("/api/conversas");
    listaConversas.replaceChildren(
      ...conversas.map((c) => {
        const item = el("li", c.id === conversaAtual ? "conversa ativa" : "conversa");
        const abrir = el("button", "conversa-titulo", c.titulo);
        abrir.type = "button";
        abrir.title = c.titulo;
        abrir.addEventListener("click", () => void abrirConversa(c.id));
        item.append(
          abrir,
          botaoApagar(`a conversa ${c.titulo}`, async () => {
            try {
              await api(`/api/conversas/${c.id}`, { method: "DELETE" });
              if (conversaAtual === c.id) novaConversa();
            } catch (err) {
              tratarErro(err);
            }
            await carregarConversas();
          }),
        );
        return item;
      }),
    );
    $("#sem-conversas").hidden = conversas.length > 0;
  } catch (err) {
    tratarErro(err);
  }
}

// Mensagem de boas-vindas de uma conversa nova. Sem documento pronto,
// orienta a enviar os arquivos primeiro. `irParaChat = false` só troca a
// saudação, sem tirar a pessoa da tela em que está.
function novaConversa(irParaChat = true): void {
  conversaAtual = null;
  mensagens.replaceChildren();
  if (temDocumentoPronto) {
    adicionarBalao(
      mensagens,
      "assistente",
      "Pergunte o que um cliente perguntaria. Vou responder só com base nos documentos da sua loja.",
    );
  } else {
    const balao = adicionarBalao(
      mensagens,
      "assistente",
      "Para começar, envie os documentos da sua loja (políticas de troca, frete, FAQ…).",
    );
    balao.append(botaoIrParaDocumentos());
  }
  void carregarConversas(); // tira o destaque da conversa anterior
  if (irParaChat) mostrarVista("chat");
}

function botaoIrParaDocumentos(): HTMLButtonElement {
  const botao = el("button", "botao botao-secundario botao-no-balao", "Ir para Documentos");
  botao.type = "button";
  botao.addEventListener("click", () => mostrarVista("documentos"));
  return botao;
}

async function abrirConversa(id: string): Promise<void> {
  try {
    const conversa = await api<{ mensagens: Mensagem[] }>(`/api/conversas/${id}`);
    conversaAtual = id;
    mensagens.replaceChildren();
    for (const m of conversa.mensagens) {
      const balao = adicionarBalao(mensagens, m.papel, m.texto);
      if (m.papel === "assistente") mostrarResposta(balao, m.texto, m.fontes ?? []);
    }
    mostrarVista("chat");
    void carregarConversas();
  } catch (err) {
    tratarErro(err);
  }
}

async function enviarPergunta(pergunta: string): Promise<void> {
  const balaoPergunta = adicionarBalao(mensagens, "usuario", pergunta);
  const balao = adicionarBalao(mensagens, "assistente", "Pensando…");
  balao.classList.add("pensando");
  ocupado(campo, botaoEnviar, true);

  const caminho = conversaAtual ? `/api/conversas/${conversaAtual}/perguntar` : "/api/conversas/perguntar";
  try {
    const dados = await postJson<RespostaPerguntar>(caminho, { pergunta });
    // Mostra a pergunta como ficou salva (dados pessoais mascarados).
    balaoPergunta.querySelector("p")!.textContent = dados.pergunta;
    mostrarResposta(balao, dados.resposta, dados.fontes);
    if (conversaAtual !== dados.conversaId) {
      conversaAtual = dados.conversaId;
    }
    void carregarConversas();
  } catch (err) {
    mostrarErro(balao, tratarErro(err));
    if (err instanceof ErroApi && err.status === 409) balao.append(botaoIrParaDocumentos());
  } finally {
    ocupado(campo, botaoEnviar, false);
    balao.scrollIntoView({ behavior: "smooth", block: "end" });
    campo.focus();
  }
}

// ---------- Documentos ----------

const ROTULO_STATUS: Record<Status, string> = {
  pendente: "Na fila",
  processando: "Processando…",
  pronto: "Pronto",
  erro: "Erro",
};

async function carregarArquivos(): Promise<void> {
  window.clearTimeout(timerArquivos);
  let dados: RespostaArquivos;
  try {
    dados = await api<RespostaArquivos>("/api/arquivos");
  } catch (err) {
    tratarErro(err);
    return;
  }

  limites = dados.limites;
  $("#texto-limites").textContent =
    `${dados.limites.extensoes.join(", ")} · até ${formatarBytes(dados.limites.bytesPorArquivo)} por arquivo`;

  const { uso } = dados;
  $("#texto-uso").textContent =
    `${uso.arquivos} de ${limites.arquivosPorConta} arquivos · ` +
    `${formatarBytes(uso.bytes)} de ${formatarBytes(limites.bytesPorConta)}`;
  const porcentagem = Math.min(100, Math.max((uso.bytes / limites.bytesPorConta) * 100, (uso.arquivos / limites.arquivosPorConta) * 100));
  $("#barra-uso").style.width = `${porcentagem}%`;

  const prontos = dados.arquivos.filter((a) => a.status === "pronto").length;
  const ficouPronto = !temDocumentoPronto && prontos > 0;
  temDocumentoPronto = prontos > 0;
  $("#contagem-documentos").textContent = String(dados.arquivos.length);
  // Se o chat estava pedindo documentos e o primeiro ficou pronto, troca a saudação.
  if (ficouPronto && conversaAtual === null && mensagens.childElementCount <= 1) novaConversa(false);

  listaArquivos.replaceChildren(
    ...dados.arquivos.map((a) => {
      const item = el("li", "arquivo");
      const info = el("div", "arquivo-info");
      info.append(el("span", "arquivo-nome", a.nome));
      const detalhe = a.status === "pronto" ? ` · ${a.chunks} trecho${a.chunks === 1 ? "" : "s"}` : "";
      info.append(el("span", "nota", `${formatarBytes(a.tamanho)}${detalhe}`));
      if (a.erro) info.append(el("span", "arquivo-erro", a.erro));

      item.append(
        info,
        el("span", `status status-${a.status}`, ROTULO_STATUS[a.status]),
        botaoApagar(`o arquivo ${a.nome}`, async () => {
          try {
            await api(`/api/arquivos/${a.id}`, { method: "DELETE" });
          } catch (err) {
            tratarErro(err);
          }
          await carregarArquivos();
        }),
      );
      return item;
    }),
  );
  $("#sem-arquivos").hidden = dados.arquivos.length > 0;

  // Enquanto houver arquivo na fila ou processando, consulta de novo a cada 3 s.
  if (dados.arquivos.some((a) => a.status === "pendente" || a.status === "processando")) {
    timerArquivos = window.setTimeout(() => void carregarArquivos(), 3000);
  }
}

// Confere no navegador o que dá para conferir antes de enviar (evita subir
// 2 MB só para ouvir "não"). O servidor confere tudo de novo.
function problemaNoArquivo(arquivo: File): string | null {
  if (!limites) return null;
  const ext = arquivo.name.includes(".") ? arquivo.name.slice(arquivo.name.lastIndexOf(".")).toLowerCase() : "";
  if (!limites.extensoes.includes(ext)) return `formato não aceito (use ${limites.extensoes.join(", ")})`;
  if (arquivo.size > limites.bytesPorArquivo) return `maior que ${formatarBytes(limites.bytesPorArquivo)}`;
  if (arquivo.size === 0) return "arquivo vazio";
  return null;
}

// Envia um arquivo por vez (a API aceita um por requisição).
async function enviarArquivos(arquivos: File[]): Promise<void> {
  avisosEnvio.replaceChildren();
  const area = $("#area-envio");
  area.classList.add("enviando");

  for (const arquivo of arquivos) {
    const problema = problemaNoArquivo(arquivo);
    if (problema) {
      avisosEnvio.append(el("li", undefined, `${arquivo.name}: ${problema}.`));
      continue;
    }
    const formulario = new FormData();
    formulario.append("arquivo", arquivo);
    try {
      // Sem content-type: o navegador monta o multipart/form-data sozinho.
      await api("/api/arquivos", { method: "POST", body: formulario });
    } catch (err) {
      avisosEnvio.append(el("li", undefined, `${arquivo.name}: ${tratarErro(err)}`));
    }
    await carregarArquivos(); // mostra o arquivo na fila logo em seguida
  }

  area.classList.remove("enviando");
}

function ligarEnvioDeArquivos(): void {
  const entrada = $<HTMLInputElement>("#arquivo");
  const area = $("#area-envio");

  entrada.addEventListener("change", () => {
    void enviarArquivos([...(entrada.files ?? [])]);
    entrada.value = ""; // permite escolher o mesmo arquivo de novo
  });

  // Arrastar e soltar: sem preventDefault o navegador abriria o arquivo.
  area.addEventListener("dragover", (evento) => {
    evento.preventDefault();
    area.classList.add("arrastando");
  });
  area.addEventListener("dragleave", () => area.classList.remove("arrastando"));
  area.addEventListener("drop", (evento) => {
    evento.preventDefault();
    area.classList.remove("arrastando");
    void enviarArquivos([...(evento.dataTransfer?.files ?? [])]);
  });
}

// ---------- Início ----------

async function iniciar(): Promise<void> {
  const email = await usuarioLogado();
  if (!email) {
    location.replace("/entrar.html");
    return;
  }
  $("#email-usuario").textContent = email;
  document.body.classList.remove("carregando");

  ligarCampoPergunta({
    formulario: $("#formulario"),
    campo,
    contador: $("#contador"),
    aviso: $("#aviso"),
    aoEnviar: (pergunta) => void enviarPergunta(pergunta),
  });
  ligarEnvioDeArquivos();

  $("#nova-conversa").addEventListener("click", () => novaConversa());
  botaoDocumentos.addEventListener("click", () => mostrarVista("documentos"));
  $("#sair").addEventListener("click", async () => {
    await postJson("/api/auth/sair", {}).catch(() => undefined);
    location.replace("/");
  });

  await carregarArquivos();
  novaConversa();
  // Conta nova, sem documentos: abre direto na tela de envio.
  if (!temDocumentoPronto && listaArquivos.childElementCount === 0) mostrarVista("documentos");
}

void iniciar();
