// Extração de texto por tipo de arquivo. Usada pela ingestão da demo
// (src/ingest.ts) e pela ingestão das contas (src/ingest-usuario.ts).
import { extname } from "node:path";
import { parse } from "csv-parse/sync";
import { extractText as extrairTextoPdf, getDocumentProxy } from "unpdf";

// Erro com mensagem pensada para o lojista: vai para a coluna `erro` da tabela
// arquivos e aparece na tela de Documentos. Nunca coloque dados internos nela.
export class ErroArquivo extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroArquivo";
  }
}

// Cada registro vira um parágrafo separado por linha em branco, assim o
// chunkText consegue cortar entre registros em vez de no meio deles.
function juntarRegistros(registros: string[]): string {
  return registros.join("\n\n");
}

// Objeto qualquer -> "chave: valor" por linha. Valores aninhados viram JSON.
function objetoParaTexto(obj: Record<string, unknown>): string {
  return Object.entries(obj)
    .filter(([, valor]) => valor !== null && valor !== undefined && valor !== "")
    .map(([chave, valor]) => `${chave}: ${typeof valor === "object" ? JSON.stringify(valor) : String(valor)}`)
    .join("\n");
}

// CSV com colunas pergunta,resposta (formato da FAQ da demo) vira
// "Pergunta: ...\nResposta: ...". Qualquer outro CSV com cabeçalho vira
// "coluna: valor" por linha, para aceitar planilhas reais dos lojistas.
export function csvToText(conteudo: string): string {
  let linhas: Record<string, string>[];
  try {
    linhas = parse(conteudo, { columns: true, skip_empty_lines: true, trim: true }) as Record<string, string>[];
  } catch {
    throw new ErroArquivo("CSV inválido. Confira se a primeira linha é o cabeçalho e se as colunas batem.");
  }
  if (linhas.length === 0) throw new ErroArquivo("CSV sem linhas de dados.");

  const ehFaq = linhas.every((l) => l.pergunta !== undefined && l.resposta !== undefined);
  return juntarRegistros(
    linhas.map((l) => (ehFaq ? `Pergunta: ${l.pergunta}\nResposta: ${l.resposta}` : objetoParaTexto(l))),
  );
}

// JSON precisa ser uma lista de objetos. Lista de tickets ({ assunto, resolucao },
// formato da demo) vira "Ticket: ...\nResolução: ..."; outros objetos viram
// "chave: valor" por linha.
export function jsonToText(conteudo: string): string {
  let dados: unknown;
  try {
    dados = JSON.parse(conteudo);
  } catch {
    throw new ErroArquivo("JSON inválido.");
  }
  if (!Array.isArray(dados) || !dados.every((d) => typeof d === "object" && d !== null && !Array.isArray(d))) {
    throw new ErroArquivo("O JSON precisa ser uma lista de objetos, como [{ \"assunto\": ..., \"resolucao\": ... }].");
  }

  const objetos = dados as Record<string, unknown>[];
  const ehTickets = objetos.every((o) => typeof o.assunto === "string" && typeof o.resolucao === "string");
  return juntarRegistros(
    objetos.map((o) => (ehTickets ? `Ticket: ${o.assunto}\nResolução: ${o.resolucao}` : objetoParaTexto(o))),
  );
}

// PDF -> texto de todas as páginas. PDF escaneado (só imagem) não tem camada
// de texto: não fazemos OCR, então ele é recusado com uma mensagem clara.
export async function pdfToText(conteudo: Buffer): Promise<string> {
  let texto: string;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(conteudo));
    ({ text: texto } = await extrairTextoPdf(pdf, { mergePages: true }));
  } catch {
    throw new ErroArquivo("Não foi possível ler o PDF. Ele pode estar corrompido ou protegido por senha.");
  }
  if (texto.trim() === "") {
    throw new ErroArquivo("PDF sem texto (parece escaneado). Envie um PDF com texto selecionável.");
  }
  return texto;
}

// Escolhe o extrator pela extensão. Arquivos de texto são lidos como UTF-8,
// sem o BOM que alguns editores do Windows colocam no início.
export async function extractText(nomeArquivo: string, conteudo: Buffer): Promise<string> {
  const ext = extname(nomeArquivo).toLowerCase();
  if (ext === ".pdf") return pdfToText(conteudo);

  const texto = conteudo.toString("utf8").replace(/^﻿/, "");
  switch (ext) {
    case ".md":
    case ".txt":
      return texto;
    case ".csv":
      return csvToText(texto);
    case ".json":
      return jsonToText(texto);
    default:
      throw new ErroArquivo(`Formato não aceito: ${ext || "(sem extensão)"}`);
  }
}

// Limpa o nome enviado pelo usuário antes de gravar. Ele aparece na tela e
// também no prompt (<trecho fonte="...">), então tiramos pastas, aspas, < > e
// outros caracteres especiais. Letras com acento, números, espaço, ponto,
// hífen e sublinhado ficam.
export function nomeSeguro(nome: string): string {
  const base = nome.split(/[\\/]/).pop() ?? "";
  const limpo = base
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._-]/gu, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(-120); // corta pelo começo para manter a extensão
  return limpo.replace(/^\.+/, "") || "arquivo";
}
