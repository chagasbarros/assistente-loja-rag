// Chat das contas com histórico: cada pergunta é respondida só com os
// documentos da própria conta, e pergunta + resposta ficam salvas no banco.
// O histórico é só guardado e exibido: cada pergunta continua sendo respondida
// sozinha, sem enviar as mensagens anteriores ao modelo (ver "Fora do escopo").
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { query, transacao } from "../db.js";
import { ErroHttp } from "../erros.js";
import { carregarIndiceUsuario } from "../indice-usuario.js";
import { maskPii } from "../pii.js";
import { ask } from "../rag.js";
import { exigirLogin, usuarioDa } from "./auth.js";

const PerguntaSchema = z.object({ pergunta: z.string().trim().min(3).max(500) });
const IdSchema = z.object({ id: z.uuid() });
const TAMANHO_TITULO = 60;

// Lê o :id da URL. Um id que nem é UUID responde 404, igual a um que não existe.
function idDaUrl(request: FastifyRequest): string {
  const params = IdSchema.safeParse(request.params);
  if (!params.success) throw new ErroHttp(404, "Conversa não encontrada.");
  return params.data.id;
}

// Garante que a conversa existe E é da conta logada.
async function conferirDono(conversaId: string, usuarioId: string): Promise<void> {
  const [conversa] = await query("SELECT 1 FROM conversas WHERE id = $1 AND usuario_id = $2", [
    conversaId,
    usuarioId,
  ]);
  if (!conversa) throw new ErroHttp(404, "Conversa não encontrada.");
}

// Título = começo da pergunta, cortado numa palavra inteira quando der.
function tituloDe(pergunta: string): string {
  if (pergunta.length <= TAMANHO_TITULO) return pergunta;
  const corte = pergunta.slice(0, TAMANHO_TITULO);
  const ultimoEspaco = corte.lastIndexOf(" ");
  return (ultimoEspaco > 20 ? corte.slice(0, ultimoEspaco) : corte) + "…";
}

export async function rotasConversas(app: FastifyInstance): Promise<void> {
  // Um handler para as duas rotas: sem :id cria uma conversa nova; com :id
  // continua uma existente. (O Fastify não aceita parâmetro opcional no meio da URL.)
  async function perguntar(request: FastifyRequest) {
    const usuario = usuarioDa(request);
    const conversaExistente = (request.params as { id?: string }).id !== undefined ? idDaUrl(request) : null;

    const dados = PerguntaSchema.safeParse(request.body);
    if (!dados.success) throw new ErroHttp(400, "Envie { pergunta } com 3 a 500 caracteres.");

    if (conversaExistente) await conferirDono(conversaExistente, usuario.id);

    const indice = await carregarIndiceUsuario(usuario.id);
    if (indice.length === 0) {
      throw new ErroHttp(409, "Envie seus documentos primeiro: ainda não há nenhum arquivo pronto na sua conta.");
    }

    // Regra 3: a pergunta é mascarada antes de tudo, inclusive de ir para o
    // histórico. (O ask() mascara de novo; aplicar duas vezes não muda nada.)
    const pergunta = maskPii(dados.data.pergunta);
    const resultado = await ask(pergunta, indice);

    // Só grava depois da resposta: se o Gemini falhar, não sobra conversa vazia.
    const conversaId = await transacao(async (cliente) => {
      let id = conversaExistente;
      if (!id) {
        const nova = await cliente.query<{ id: string }>(
          "INSERT INTO conversas (usuario_id, titulo) VALUES ($1, $2) RETURNING id",
          [usuario.id, tituloDe(pergunta)],
        );
        id = nova.rows[0]!.id;
      }
      await cliente.query("INSERT INTO mensagens (conversa_id, papel, texto) VALUES ($1, 'usuario', $2)", [id, pergunta]);
      await cliente.query(
        "INSERT INTO mensagens (conversa_id, papel, texto, fontes, uso) VALUES ($1, 'assistente', $2, $3, $4)",
        [id, resultado.resposta, JSON.stringify(resultado.fontes), JSON.stringify(resultado.uso)],
      );
      return id;
    });

    // Regra 4: só tokens e arquivos usados, nunca o texto da pergunta.
    const arquivos = [...new Set(resultado.fontes.map((f) => f.arquivo))];
    request.log.info({ tokens: resultado.uso, arquivos, conversaId }, "pergunta respondida");

    // `pergunta` volta mascarada: é o texto que ficou salvo no histórico.
    return { conversaId, pergunta, ...resultado };
  }

  app.post("/api/conversas/perguntar", { preHandler: exigirLogin }, perguntar);
  app.post("/api/conversas/:id/perguntar", { preHandler: exigirLogin }, perguntar);

  // Lista as conversas, da mais recente (última mensagem) para a mais antiga.
  app.get("/api/conversas", { preHandler: exigirLogin }, async (request) => {
    const usuario = usuarioDa(request);
    const conversas = await query(
      `SELECT c.id, c.titulo, c.criado_em, max(m.criado_em) AS atualizado_em
         FROM conversas c LEFT JOIN mensagens m ON m.conversa_id = c.id
        WHERE c.usuario_id = $1
        GROUP BY c.id
        ORDER BY atualizado_em DESC NULLS LAST
        LIMIT 100`,
      [usuario.id],
    );
    return { conversas };
  });

  // Uma conversa com todas as mensagens, na ordem em que foram gravadas.
  app.get("/api/conversas/:id", { preHandler: exigirLogin }, async (request) => {
    const usuario = usuarioDa(request);
    const id = idDaUrl(request);

    const [conversa] = await query("SELECT id, titulo, criado_em FROM conversas WHERE id = $1 AND usuario_id = $2", [
      id,
      usuario.id,
    ]);
    if (!conversa) throw new ErroHttp(404, "Conversa não encontrada.");

    const mensagens = await query(
      "SELECT id, papel, texto, fontes, uso, criado_em FROM mensagens WHERE conversa_id = $1 ORDER BY id",
      [id],
    );
    return { ...conversa, mensagens };
  });

  // Apaga a conversa e, pelo ON DELETE CASCADE, as mensagens dela.
  app.delete("/api/conversas/:id", { preHandler: exigirLogin }, async (request) => {
    const usuario = usuarioDa(request);
    const apagadas = await query("DELETE FROM conversas WHERE id = $1 AND usuario_id = $2 RETURNING id", [
      idDaUrl(request),
      usuario.id,
    ]);
    if (apagadas.length === 0) throw new ErroHttp(404, "Conversa não encontrada.");
    return { ok: true };
  });
}
