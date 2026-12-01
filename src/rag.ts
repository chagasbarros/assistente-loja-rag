// RAG: junta as peças (máscara de PII -> embedding -> busca -> resposta).
import { maskPii } from "./pii.js";
import { embedQuery } from "./embeddings.js";
import { loadIndex, search, type IndexedChunk } from "./store.js";
import { answer, type Answer } from "./llm.js";

// Índice da DEMO, carregado uma única vez quando o módulo é importado (na
// subida do servidor). Se não existir, o servidor nem sobe e a mensagem
// explica o motivo.
const indiceDemo = loadIndex();

// `indice` é o conjunto de documentos onde buscar: por padrão o da demo
// (POST /perguntar e npm run eval); nas contas, o de carregarIndiceUsuario().
export async function ask(pergunta: string, indice: IndexedChunk[] = indiceDemo, k = 4): Promise<Answer> {
  // Mascara ANTES de embedar e de enviar ao Gemini.
  const masked = maskPii(pergunta);
  const queryVector = await embedQuery(masked);
  const hits = search(indice, queryVector, k);
  return answer(masked, hits);
}
