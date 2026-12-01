// Cria (ou confere) as tabelas executando db/schema.sql.
// Seguro de rodar de novo: o esquema só usa CREATE ... IF NOT EXISTS.
import { readFileSync } from "node:fs";
import { pool } from "./db.js";

async function main(): Promise<void> {
  const sql = readFileSync("db/schema.sql", "utf8");
  await pool.query(sql); // sem parâmetros, o pg aceita vários comandos de uma vez

  const tabelas = await pool.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
  );
  console.log(`Tabelas: ${tabelas.rows.map((t) => t.table_name).join(", ")}`);
}

main()
  .catch((err: unknown) => {
    // Só nome e mensagem: o objeto de erro do pg pode trazer a connection string.
    const e = err as { name?: string; message?: string };
    console.error(`Erro: ${e.name ?? "Error"}: ${e.message ?? String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
