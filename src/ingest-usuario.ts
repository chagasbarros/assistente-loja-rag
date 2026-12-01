// Ingestão dos arquivos enviados pelas contas. É o mesmo caminho da demo
// (extrair -> mascarar -> quebrar -> embedar), só que lendo e gravando no banco:
//   arquivos.conteudo (raw)  ->  chunks.texto + chunks.embedding (processed + index)
import { pool, query } from "./db.js";
import { chunkText } from "./chunk.js";
import { embedDocuments } from "./embeddings.js";
import { ErroArquivo, extractText } from "./extract.js";
import { MAX_CARACTERES_ARQUIVO } from "./limites.js";
import { maskPii } from "./pii.js";
import { ModelError } from "./retry.js";

const BATCH_SIZE = 16; // igual ao build-index.ts: vários textos por chamada

// Fila em memória: processa UM arquivo por vez. Se o lojista subir 10 arquivos
// juntos, as chamadas de embedding não saem todas ao mesmo tempo (o que
// estouraria o limite por minuto do Gemini). É só uma cadeia de Promises:
// cada novo arquivo espera o anterior terminar.
let fila: Promise<void> = Promise.resolve();

export function enfileirar(arquivoId: string): void {
  fila = fila.then(() => processarArquivo(arquivoId));
}

// Na subida do servidor: um arquivo que estava na fila ou no meio do
// processamento quando o servidor caiu/reiniciou não vai ser retomado.
// Marcamos como erro para o lojista enviar de novo (em vez de ficar
// "processando" para sempre na tela).
export async function marcarInterrompidos(): Promise<number> {
  const linhas = await query(
    `UPDATE arquivos SET status = 'erro', erro = 'Processamento interrompido. Apague e envie o arquivo de novo.'
      WHERE status IN ('pendente', 'processando') RETURNING id`,
  );
  return linhas.length;
}

// Converte qualquer erro em uma mensagem que pode ir para a tela.
function mensagemDeErro(err: unknown): string {
  if (err instanceof ErroArquivo) return err.message;
  if (err instanceof ModelError) {
    return err.status === 429
      ? "Limite de uso do serviço de IA atingido. Apague e envie de novo mais tarde."
      : "Falha no serviço de IA. Apague e envie o arquivo de novo.";
  }
  return "Erro inesperado ao processar o arquivo.";
}

export async function processarArquivo(arquivoId: string): Promise<void> {
  // "pendente -> processando" no próprio UPDATE: se o arquivo foi apagado
  // enquanto esperava na fila, nada é devolvido e não há o que fazer.
  const [arquivo] = await query<{ usuario_id: string; nome: string; conteudo: Buffer }>(
    `UPDATE arquivos SET status = 'processando'
      WHERE id = $1 AND status = 'pendente'
      RETURNING usuario_id, nome, conteudo`,
    [arquivoId],
  );
  if (!arquivo) return;

  const inicio = Date.now();
  try {
    const texto = await extractText(arquivo.nome, arquivo.conteudo);
    if (texto.trim() === "") throw new ErroArquivo("O arquivo não tem texto.");
    if (texto.length > MAX_CARACTERES_ARQUIVO) {
      throw new ErroArquivo(
        `O arquivo tem ${texto.length.toLocaleString("pt-BR")} caracteres de texto; o limite é ` +
          `${MAX_CARACTERES_ARQUIVO.toLocaleString("pt-BR")}. Divida em arquivos menores.`,
      );
    }

    // Regra 3: mascara ANTES de quebrar, embedar e gravar.
    const pedacos = chunkText(maskPii(texto));

    const vetores: number[][] = [];
    for (let i = 0; i < pedacos.length; i += BATCH_SIZE) {
      vetores.push(...(await embedDocuments(pedacos.slice(i, i + BATCH_SIZE))));
    }

    await gravarChunks(arquivoId, arquivo.usuario_id, pedacos, vetores);
    console.info(
      JSON.stringify({ msg: "arquivo processado", arquivoId, chunks: pedacos.length, ms: Date.now() - inicio }),
    );
  } catch (err) {
    // Só o nome do erro no log: a mensagem pode citar trechos do conteúdo.
    console.error(JSON.stringify({ msg: "falha ao processar arquivo", arquivoId, erro: (err as Error).name }));
    await query("UPDATE arquivos SET status = 'erro', erro = $2 WHERE id = $1", [arquivoId, mensagemDeErro(err)]);
  }
}

// Grava os chunks e marca o arquivo como pronto numa TRANSAÇÃO: ou entra tudo,
// ou nada. Sem ela, uma falha no meio deixaria um arquivo com metade dos chunks.
async function gravarChunks(
  arquivoId: string,
  usuarioId: string,
  pedacos: string[],
  vetores: number[][],
): Promise<void> {
  const cliente = await pool.connect(); // transação precisa da MESMA conexão
  try {
    await cliente.query("BEGIN");
    await cliente.query("DELETE FROM chunks WHERE arquivo_id = $1", [arquivoId]);
    for (let i = 0; i < pedacos.length; i++) {
      await cliente.query(
        "INSERT INTO chunks (arquivo_id, usuario_id, posicao, texto, embedding) VALUES ($1, $2, $3, $4, $5)",
        [arquivoId, usuarioId, i, pedacos[i], vetores[i]],
      );
    }
    await cliente.query("UPDATE arquivos SET status = 'pronto', erro = NULL WHERE id = $1", [arquivoId]);
    await cliente.query("COMMIT");
  } catch (err) {
    await cliente.query("ROLLBACK");
    throw err;
  } finally {
    cliente.release(); // devolve a conexão ao Pool
  }
}
