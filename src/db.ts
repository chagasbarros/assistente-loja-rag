// Conexão com o Postgres do Supabase. Um único Pool para o processo inteiro:
// ele reaproveita conexões em vez de abrir uma nova a cada consulta.
// Use a string do "Session pooler" (painel > Connect): a conexão direta do
// plano gratuito é só IPv6 e não funciona no Render.
import pg from "pg";

const { DATABASE_URL } = process.env;
if (!DATABASE_URL) {
  throw new Error("Defina DATABASE_URL no .env (veja .env.example).");
}

export const pool = new pg.Pool({
  connectionString: DATABASE_URL,
  max: 5, // o plano gratuito do Supabase limita o número de conexões
});

// Atalho tipado. SEMPRE passe valores em `params` ($1, $2...), nunca montando
// a string do SQL com eles: é isso que evita SQL injection.
export async function query<T extends pg.QueryResultRow>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query<T>(sql, params);
  return result.rows;
}
