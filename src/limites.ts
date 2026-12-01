// Limites de upload por arquivo e por conta. Os motivos de cada valor estão no
// CLAUDE.md ("Limites de upload"). Para mudar, mude só aqui.

const MB = 1024 * 1024;

export const EXTENSOES_ACEITAS = [".md", ".txt", ".csv", ".json", ".pdf"] as const;

// Tamanho do arquivo enviado. Um PDF de 2 MB costuma ter de 20 a 60 páginas.
export const MAX_BYTES_ARQUIVO = 2 * MB;

// Texto extraído de um arquivo. É o que custa de verdade: 300 mil caracteres
// dão ~170 chunks, ou seja, ~11 chamadas de embedding em lotes de 16.
export const MAX_CARACTERES_ARQUIVO = 300_000;

// Por conta: ~1.000 chunks no máximo, a busca em memória continua instantânea.
export const MAX_ARQUIVOS_CONTA = 20;
export const MAX_BYTES_CONTA = 10 * MB;
