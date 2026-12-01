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

// Executa `fn` numa TRANSAÇÃO: ou tudo que ela gravar entra, ou nada entra.
// A transação precisa da MESMA conexão do começo ao fim, por isso `fn` recebe
// um cliente próprio em vez de usar query().
export async function transacao<T>(fn: (cliente: pg.PoolClient) => Promise<T>): Promise<T> {
  const cliente = await pool.connect();
  try {
    await cliente.query("BEGIN");
    const resultado = await fn(cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (err) {
    await cliente.query("ROLLBACK");
    throw err;
  } finally {
    cliente.release(); // devolve a conexão ao Pool
  }
}
