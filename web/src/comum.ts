// Peças usadas pelas três páginas (landing, entrar e app): chamadas à API,
// criação de elementos e a exibição das respostas do assistente.
//
// Regra de segurança do frontend: texto que vem do modelo, do usuário ou da
// API entra na página SÓ por textContent / append(string), nunca por
// innerHTML. Assim nenhum texto consegue virar HTML ou script (XSS).

// Espelha o retorno de answer() em src/llm.ts do backend. Fica duplicado de
// propósito: o frontend não importa nada do backend, só conhece o contrato da API.
export interface Fonte {
  trecho: number;
  arquivo: string;
  score: number;
}

export interface Answer {
  resposta: string;
  fontes: Fonte[];
  uso: { entrada: number; saida: number; total: number };
}

// Erro de uma chamada à API, já com a mensagem amigável que a API devolveu.
export class ErroApi extends Error {
  status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}

// fetch + JSON + tratamento de erro num lugar só. A API sempre responde
// { erro: "..." } quando dá errado; essa mensagem vira o ErroApi.
// status 0 = nem chegou na API (servidor parado, sem internet...).
export async function api<T>(caminho: string, opcoes: RequestInit = {}): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(caminho, opcoes);
  } catch {
    throw new ErroApi(0, "Não foi possível falar com o servidor. Verifique sua conexão.");
  }
  // Se o corpo não for JSON (ex.: página de erro de um proxy), segue com {}.
  const dados: unknown = await resposta.json().catch(() => ({}));
  if (!resposta.ok) {
    throw new ErroApi(resposta.status, (dados as { erro?: string }).erro ?? "Algo deu errado. Tente novamente.");
  }
  return dados as T;
}

// Atalho para POST com corpo JSON.
export function postJson<T>(caminho: string, corpo: unknown): Promise<T> {
  return api<T>(caminho, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

// Cria um elemento com classe e texto opcionais: el("p", "aviso", "Olá").
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  classe?: string,
  texto?: string,
): HTMLElementTagNameMap[K] {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

// querySelector que falha com uma mensagem clara se o HTML mudar.
export function $<T extends HTMLElement>(seletor: string): T {
  const elemento = document.querySelector<T>(seletor);
  if (!elemento) throw new Error(`Elemento não encontrado: ${seletor}`);
  return elemento;
}

// ---------- Chat ----------

// Cria um balão de mensagem no fim da lista e rola até ele.
export function adicionarBalao(
  lista: HTMLElement,
  tipo: "usuario" | "assistente" | "erro",
  texto: string,
): HTMLDivElement {
  const balao = el("div", `msg ${tipo}`);
  balao.append(el("p", undefined, texto));
  lista.append(balao);
  balao.scrollIntoView({ behavior: "smooth", block: "end" });
  return balao;
}

// Converte **negrito** em <strong> sem usar innerHTML: divide o texto pelos
// "**"; os pedaços de posição ímpar estavam entre asteriscos.
export function textoComNegrito(texto: string): DocumentFragment {
  const fragmento = document.createDocumentFragment();
  texto.split("**").forEach((pedaco, i) => {
    if (i % 2 === 1) {
      fragmento.append(el("strong", undefined, pedaco));
    } else {
      fragmento.append(pedaco); // string vira nó de texto, sem interpretar HTML
    }
  });
  return fragmento;
}

// Citações que o modelo coloca no texto: [1], [2], [1, 2]...
const CITACAO = /\s*\[(\d+(?:\s*,\s*\d+)*)\]/g;

// Preenche o balão com a resposta sem os números de citação e, embaixo, só os
// arquivos que o modelo citou. A API continua devolvendo o [1] (útil para
// depurar); só a exibição esconde o número.
export function mostrarResposta(balao: HTMLDivElement, resposta: string, fontes: Fonte[]): void {
  balao.className = "msg assistente";

  // Lê os números citados ANTES de removê-los do texto. "[1, 2]" vira 1 e 2.
  const citados = new Set(
    [...resposta.matchAll(CITACAO)].flatMap((m) => m[1]!.split(",").map((n) => Number(n.trim()))),
  );

  // Remove a citação e o espaço antes dela: "produto [1]." vira "produto.".
  const semCitacao = resposta.replace(CITACAO, "").trim();
  balao.replaceChildren(el("p"));
  balao.querySelector("p")!.append(textoComNegrito(semCitacao));

  const arquivos = [...new Set(fontes.filter((f) => citados.has(f.trecho)).map((f) => f.arquivo))];
  if (arquivos.length > 0) {
    balao.append(el("p", "fontes", `Fonte: ${arquivos.join(", ")}`));
  }
}

export function mostrarErro(balao: HTMLDivElement, mensagem: string): void {
  balao.className = "msg erro";
  balao.replaceChildren(el("p", undefined, mensagem));
}

// Liga um formulário de pergunta: contador, Enter envia (Shift+Enter quebra
// a linha) e a mesma regra do zod no servidor (3 a 500 caracteres após trim).
// `aoEnviar` recebe a pergunta já validada.
export function ligarCampoPergunta(opcoes: {
  formulario: HTMLFormElement;
  campo: HTMLTextAreaElement;
  contador: HTMLElement;
  aviso: HTMLElement;
  aoEnviar: (pergunta: string) => void;
}): void {
  const { formulario, campo, contador, aviso, aoEnviar } = opcoes;

  formulario.addEventListener("submit", (evento) => {
    evento.preventDefault(); // impede o recarregamento da página
    const pergunta = campo.value.trim();
    if (pergunta.length < 3 || pergunta.length > 500) {
      aviso.textContent = "A pergunta precisa ter de 3 a 500 caracteres.";
      return;
    }
    aviso.textContent = "";
    campo.value = "";
    contador.textContent = "0/500";
    aoEnviar(pergunta);
  });

  campo.addEventListener("keydown", (evento) => {
    if (evento.key === "Enter" && !evento.shiftKey) {
      evento.preventDefault();
      formulario.requestSubmit();
    }
  });

  campo.addEventListener("input", () => {
    contador.textContent = `${campo.value.length}/500`;
    aviso.textContent = "";
  });
}

// Liga/desliga o campo e o botão enquanto espera a resposta.
export function ocupado(campo: HTMLTextAreaElement, botao: HTMLButtonElement, sim: boolean): void {
  campo.disabled = sim;
  botao.disabled = sim;
  botao.textContent = sim ? "Aguarde…" : "Enviar";
}

// Retorna o e-mail se houver sessão válida, ou null.
export async function usuarioLogado(): Promise<string | null> {
  try {
    const { email } = await api<{ email: string }>("/api/eu");
    return email;
  } catch {
    return null;
  }
}
