// Documentos de cada conta: enviar, listar e apagar.
// Todas as rotas exigem login e TODO SQL filtra pelo usuario_id da sessão.
import { extname } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { query } from "../db.js";
import { ErroHttp } from "../erros.js";
import { nomeSeguro } from "../extract.js";
import { enfileirar } from "../ingest-usuario.js";
import { invalidarIndiceUsuario } from "../indice-usuario.js";
import {
  EXTENSOES_ACEITAS,
  MAX_ARQUIVOS_CONTA,
  MAX_BYTES_ARQUIVO,
  MAX_BYTES_CONTA,
  MAX_CARACTERES_ARQUIVO,
} from "../limites.js";
import { exigirLogin, usuarioDa } from "./auth.js";

const IdSchema = z.object({ id: z.uuid() });

function ehExtensaoAceita(ext: string): ext is (typeof EXTENSOES_ACEITAS)[number] {
  return (EXTENSOES_ACEITAS as readonly string[]).includes(ext);
}

async function usoDaConta(usuarioId: string): Promise<{ arquivos: number; bytes: number }> {
  const [uso] = await query<{ arquivos: number; bytes: number }>(
    "SELECT count(*)::int AS arquivos, coalesce(sum(tamanho), 0)::int AS bytes FROM arquivos WHERE usuario_id = $1",
    [usuarioId],
  );
  return uso!;
}

export async function rotasArquivos(app: FastifyInstance): Promise<void> {
  // Envio: multipart/form-data com um único arquivo (qualquer nome de campo).
  app.post("/api/arquivos", { preHandler: exigirLogin }, async (request, reply) => {
    const usuario = usuarioDa(request);

    const parte = await request.file();
    if (!parte) throw new ErroHttp(400, "Envie um arquivo.");

    const nome = nomeSeguro(parte.filename);
    const ext = extname(nome).toLowerCase();
    if (!ehExtensaoAceita(ext)) {
      parte.file.resume(); // descarta o resto do upload
      throw new ErroHttp(415, `Formato não aceito. Use ${EXTENSOES_ACEITAS.join(", ")}.`);
    }

    // toBuffer() lê o arquivo inteiro na memória (no máximo 2 MB, por causa do
    // limite registrado no server.ts) e lança erro se passar do limite.
    let conteudo: Buffer;
    try {
      conteudo = await parte.toBuffer();
    } catch (err) {
      if ((err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        throw new ErroHttp(413, `Arquivo maior que ${MAX_BYTES_ARQUIVO / 1024 / 1024} MB.`);
      }
      throw err;
    }
    if (conteudo.length === 0) throw new ErroHttp(400, "O arquivo está vazio.");

    // Limites da conta. Duas requisições simultâneas podem passar juntas do
    // limite por um arquivo; para um projeto de estudo, é aceitável.
    const uso = await usoDaConta(usuario.id);
    if (uso.arquivos >= MAX_ARQUIVOS_CONTA) {
      throw new ErroHttp(409, `Limite de ${MAX_ARQUIVOS_CONTA} arquivos por conta. Apague algum antes de enviar outro.`);
    }
    if (uso.bytes + conteudo.length > MAX_BYTES_CONTA) {
      throw new ErroHttp(413, `Limite de ${MAX_BYTES_CONTA / 1024 / 1024} MB por conta. Apague algum arquivo antes.`);
    }

    // Nomes repetidos confundiriam as fontes citadas nas respostas.
    const [repetido] = await query("SELECT 1 FROM arquivos WHERE usuario_id = $1 AND nome = $2", [usuario.id, nome]);
    if (repetido) throw new ErroHttp(409, "Já existe um arquivo com esse nome. Apague o antigo antes.");

    const [arquivo] = await query<{ id: string }>(
      "INSERT INTO arquivos (usuario_id, nome, tipo, tamanho, conteudo) VALUES ($1, $2, $3, $4, $5) RETURNING id",
      [usuario.id, nome, ext, conteudo.length, conteudo],
    );
    enfileirar(arquivo!.id);

    // Regra 4: no log, só id, tipo e tamanho (o nome pode conter dado pessoal).
    request.log.info({ arquivoId: arquivo!.id, tipo: ext, bytes: conteudo.length }, "arquivo recebido");

    // 202 = aceito, mas ainda processando. A tela consulta GET /api/arquivos.
    return reply.code(202).send({ id: arquivo!.id, nome, status: "pendente" });
  });

  // Lista com status (para a tela acompanhar o processamento), uso e limites.
  app.get("/api/arquivos", { preHandler: exigirLogin }, async (request) => {
    const usuario = usuarioDa(request);
    const arquivos = await query(
      `SELECT a.id, a.nome, a.tipo, a.tamanho, a.status, a.erro, a.criado_em,
              (SELECT count(*)::int FROM chunks c WHERE c.arquivo_id = a.id) AS chunks
         FROM arquivos a
        WHERE a.usuario_id = $1
        ORDER BY a.criado_em DESC`,
      [usuario.id],
    );
    return {
      arquivos,
      uso: await usoDaConta(usuario.id),
      limites: {
        extensoes: EXTENSOES_ACEITAS,
        bytesPorArquivo: MAX_BYTES_ARQUIVO,
        caracteresPorArquivo: MAX_CARACTERES_ARQUIVO,
        arquivosPorConta: MAX_ARQUIVOS_CONTA,
        bytesPorConta: MAX_BYTES_CONTA,
      },
    };
  });

  // Apaga o arquivo e, pelo ON DELETE CASCADE, os chunks dele.
  // Exceção consciente ao "raw nunca apagar": o dono pode remover o que enviou (LGPD).
  app.delete("/api/arquivos/:id", { preHandler: exigirLogin }, async (request) => {
    const usuario = usuarioDa(request);
    const params = IdSchema.safeParse(request.params);
    if (!params.success) throw new ErroHttp(404, "Arquivo não encontrado.");

    // "AND usuario_id": apagar arquivo de outra conta dá 404, como se não existisse.
    const apagados = await query("DELETE FROM arquivos WHERE id = $1 AND usuario_id = $2 RETURNING id", [
      params.data.id,
      usuario.id,
    ]);
    if (apagados.length === 0) throw new ErroHttp(404, "Arquivo não encontrado.");
    invalidarIndiceUsuario(usuario.id); // os chunks dele saíram do banco

    request.log.info({ arquivoId: params.data.id }, "arquivo apagado");
    return { ok: true };
  });
}
