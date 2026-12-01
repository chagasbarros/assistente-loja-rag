// Ingestão da DEMO: lê os originais de datalake/raw, extrai o texto, mascara
// dados pessoais, quebra em chunks e grava datalake/processed/chunks.jsonl.
// raw/ é somente leitura: aqui só lemos de lá.
// (A ingestão dos arquivos enviados pelas contas fica em src/ingest-usuario.ts.)
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chunkText } from "./chunk.js";
import { extractText } from "./extract.js";
import { maskPii } from "./pii.js";
import type { Chunk } from "./types.js";

const RAW_DIR = "datalake/raw";
const PROCESSED_DIR = "datalake/processed";
const OUTPUT = join(PROCESSED_DIR, "chunks.jsonl");

async function main(): Promise<void> {
  // Ordena para o resultado ser sempre o mesmo, independente do sistema.
  const files = readdirSync(RAW_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

  const chunks: Chunk[] = [];

  for (const file of files) {
    const content = readFileSync(join(RAW_DIR, file)); // Buffer: o extrator decide como ler
    // Mascara ANTES de quebrar e gravar: nada com dado pessoal chega a processed/.
    const text = maskPii(await extractText(file, content));
    chunkText(text).forEach((piece, position) => {
      chunks.push({ id: `${file}#${position}`, source: file, position, text: piece });
    });
  }

  mkdirSync(PROCESSED_DIR, { recursive: true });
  const jsonl = chunks.map((c) => JSON.stringify(c)).join("\n") + "\n";
  writeFileSync(OUTPUT, jsonl, "utf8");

  console.log(`${files.length} arquivos -> ${chunks.length} chunks`);
}

main().catch((err: unknown) => {
  const e = err as { name?: string; message?: string };
  console.error(`Erro: ${e.name ?? "Error"}: ${e.message ?? String(err)}`);
  process.exit(1);
});
