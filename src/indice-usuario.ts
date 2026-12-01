// Índice de cada conta: os chunks + embeddings da tabela `chunks`, no mesmo
// formato do índice da demo (IndexedChunk[]), para o search() do store.ts
// funcionar igual nos dois casos.
//
// Fica separado do store.ts de propósito: o store.ts é usado pela demo
// (eval, build-index) e não deve depender do banco.
import { query } from "./db.js";
import type { IndexedChunk } from "./store.js";

// Cache em memória: ler ~1.000 vetores do banco a cada pergunta seria lento.
// Limitado a poucas contas porque cada índice cheio ocupa alguns MB de RAM
// (o Render gratuito tem 512 MB). O Map guarda a ordem de inserção: quando
// enche, sai a conta que entrou há mais tempo.
const MAX_CONTAS_EM_CACHE = 20;
const cache = new Map<string, IndexedChunk[]>();

export async function carregarIndiceUsuario(usuarioId: string): Promise<IndexedChunk[]> {
  const emCache = cache.get(usuarioId);
  if (emCache) return emCache;

  // Só arquivos "pronto". O nome do arquivo vira a fonte citada na resposta,
  // e o id segue o formato da demo ("faq.csv#3").
  const linhas = await query<{ nome: string; posicao: number; texto: string; embedding: number[] }>(
    `SELECT a.nome, c.posicao, c.texto, c.embedding
       FROM chunks c JOIN arquivos a ON a.id = c.arquivo_id
      WHERE c.usuario_id = $1 AND a.status = 'pronto'
      ORDER BY a.nome, c.posicao`,
    [usuarioId],
  );

  const indice: IndexedChunk[] = linhas.map((l) => ({
    id: `${l.nome}#${l.posicao}`,
    source: l.nome,
    position: l.posicao,
    text: l.texto,
    embedding: l.embedding, // real[] chega do pg como number[]
  }));

  if (cache.size >= MAX_CONTAS_EM_CACHE) {
    const maisAntiga = cache.keys().next().value;
    if (maisAntiga !== undefined) cache.delete(maisAntiga);
  }
  cache.set(usuarioId, indice);
  return indice;
}

// Chamado quando a conta ganha ou perde chunks (arquivo processado ou apagado).
export function invalidarIndiceUsuario(usuarioId: string): void {
  cache.delete(usuarioId);
}
