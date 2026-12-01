// Rotas de login por código e o hook exigirLogin, usado pelas rotas das contas.
//
// Fluxo:
//   1. POST /api/auth/codigo { email }          -> gera o código e manda por e-mail
//   2. POST /api/auth/entrar { email, codigo }  -> confere, cria conta/sessão e grava o cookie
//   3. GET  /api/eu                             -> quem está logado
//   4. POST /api/auth/sair                      -> encerra a sessão
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { query } from "../db.js";
import { enviarCodigo } from "../email.js";
import { ErroHttp } from "../erros.js";
import {
  CODIGO_VALIDADE_MS,
  CODIGO_MAX_TENTATIVAS,
  SESSAO_VALIDADE_MS,
  gerarCodigo,
  gerarToken,
  hashSegredo,
  hashesIguais,
  situacaoCodigo,
  type RegistroCodigo,
} from "../auth.js";

const COOKIE = "sessao";

export interface UsuarioLogado {
  id: string;
  email: string;
}

// Avisa o TypeScript que toda requisição tem o campo `usuario`
// (preenchido pelo exigirLogin; null nas rotas públicas).
declare module "fastify" {
  interface FastifyRequest {
    usuario: UsuarioLogado | null;
  }
}

// E-mail sempre em minúsculas e sem espaços: "Ana@X.com " e "ana@x.com" são a mesma conta.
const Email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const PedirCodigoSchema = z.object({ email: Email });
const EntrarSchema = z.object({ email: Email, codigo: z.string().trim().regex(/^\d{6}$/) });

// Mensagem única para qualquer falha no código: não diz se o problema foi
// código errado, expirado ou tentativas esgotadas (não ajuda quem está chutando).
const CODIGO_INVALIDO = "Código inválido ou expirado. Peça um novo código.";

// preHandler das rotas que exigem login: lê o cookie, procura a sessão pelo
// hash do token e preenche request.usuario. Sem sessão válida -> 401.
export async function exigirLogin(request: FastifyRequest): Promise<void> {
  const token = request.cookies[COOKIE];
  if (!token) throw new ErroHttp(401, "Faça login para continuar.");

  const [linha] = await query<UsuarioLogado>(
    `SELECT u.id, u.email
       FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token_hash = $1 AND s.expira_em > now()`,
    [hashSegredo(token)],
  );
  if (!linha) throw new ErroHttp(401, "Sua sessão expirou. Entre novamente.");
  request.usuario = linha;
}

// Atalho para os handlers protegidos: devolve o usuário já com o tipo certo.
export function usuarioDa(request: FastifyRequest): UsuarioLogado {
  if (!request.usuario) throw new ErroHttp(401, "Faça login para continuar.");
  return request.usuario;
}

function gravarCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(COOKIE, token, {
    path: "/",
    httpOnly: true, // o JavaScript da página não consegue ler o cookie (protege contra XSS)
    sameSite: "lax", // não vai em POST vindo de outro site (protege contra CSRF)
    secure: process.env.NODE_ENV === "production", // só HTTPS em produção
    maxAge: SESSAO_VALIDADE_MS / 1000, // em segundos
  });
}

export async function rotasAuth(app: FastifyInstance): Promise<void> {
  app.decorateRequest("usuario", null);

  app.post("/api/auth/codigo", async (request) => {
    const dados = PedirCodigoSchema.safeParse(request.body);
    if (!dados.success) throw new ErroHttp(400, "Informe um e-mail válido.");
    const { email } = dados.data;

    // Limite contado no banco: 1 código por minuto e 5 por hora para cada e-mail.
    const [contagem] = await query<{ ultimo_minuto: number; ultima_hora: number }>(
      `SELECT count(*) FILTER (WHERE criado_em > now() - interval '1 minute')::int AS ultimo_minuto,
              count(*)::int AS ultima_hora
         FROM codigos_login
        WHERE email = $1 AND criado_em > now() - interval '1 hour'`,
      [email],
    );
    if (contagem!.ultimo_minuto >= 1 || contagem!.ultima_hora >= 5) {
      throw new ErroHttp(429, "Aguarde um pouco antes de pedir outro código.");
    }

    const codigo = gerarCodigo();
    await query(
      "INSERT INTO codigos_login (email, codigo_hash, expira_em) VALUES ($1, $2, $3)",
      [email, hashSegredo(codigo), new Date(Date.now() + CODIGO_VALIDADE_MS)],
    );

    try {
      await enviarCodigo(email, codigo);
    } catch (err) {
      request.log.error({ erro: (err as Error).name }, "falha ao enviar o código de login");
      throw new ErroHttp(502, "Não foi possível enviar o e-mail. Tente novamente.");
    }

    // Mesma resposta exista a conta ou não: não revela quem é cliente.
    request.log.info("código de login enviado");
    return { ok: true };
  });

  app.post("/api/auth/entrar", async (request, reply) => {
    const dados = EntrarSchema.safeParse(request.body);
    if (!dados.success) throw new ErroHttp(400, "Informe o e-mail e o código de 6 dígitos.");
    const { email, codigo } = dados.data;

    // Só o código MAIS RECENTE do e-mail vale; pedir outro invalida os anteriores.
    const [registro] = await query<RegistroCodigo & { id: number; codigo_hash: string }>(
      `SELECT id, codigo_hash, expira_em, tentativas, usado_em
         FROM codigos_login WHERE email = $1
        ORDER BY criado_em DESC, id DESC LIMIT 1`,
      [email],
    );
    if (!registro || situacaoCodigo(registro) !== "valido") {
      throw new ErroHttp(400, CODIGO_INVALIDO);
    }

    // Conta a tentativa ANTES de comparar. O "tentativas < máx." no WHERE torna
    // isso atômico: duas requisições ao mesmo tempo não passam do limite.
    const contada = await query(
      "UPDATE codigos_login SET tentativas = tentativas + 1 WHERE id = $1 AND tentativas < $2 RETURNING id",
      [registro.id, CODIGO_MAX_TENTATIVAS],
    );
    if (contada.length === 0 || !hashesIguais(hashSegredo(codigo), registro.codigo_hash)) {
      throw new ErroHttp(400, CODIGO_INVALIDO);
    }

    // Marca como usado. "usado_em IS NULL" garante uso único mesmo com dois envios simultâneos.
    const usado = await query(
      "UPDATE codigos_login SET usado_em = now() WHERE id = $1 AND usado_em IS NULL RETURNING id",
      [registro.id],
    );
    if (usado.length === 0) throw new ErroHttp(400, CODIGO_INVALIDO);

    // Cria a conta no primeiro login. O "DO UPDATE" sem efeito real serve para
    // o RETURNING devolver o id também quando a conta já existe.
    const [usuario] = await query<{ id: string }>(
      `INSERT INTO usuarios (email) VALUES ($1)
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
       RETURNING id`,
      [email],
    );

    const token = gerarToken();
    await query("INSERT INTO sessoes (usuario_id, token_hash, expira_em) VALUES ($1, $2, $3)", [
      usuario!.id,
      hashSegredo(token),
      new Date(Date.now() + SESSAO_VALIDADE_MS),
    ]);

    gravarCookie(reply, token);
    request.log.info("login realizado");
    return { ok: true };
  });

  app.get("/api/eu", { preHandler: exigirLogin }, async (request) => {
    return { email: usuarioDa(request).email };
  });

  // Sair funciona mesmo sem sessão válida: só apaga o que existir.
  app.post("/api/auth/sair", async (request, reply) => {
    const token = request.cookies[COOKIE];
    if (token) await query("DELETE FROM sessoes WHERE token_hash = $1", [hashSegredo(token)]);
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });
}
