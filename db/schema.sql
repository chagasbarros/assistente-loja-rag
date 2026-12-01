-- Esquema do banco (Supabase / Postgres 13+). Pode rodar várias vezes: tudo usa IF NOT EXISTS.
-- gen_random_uuid() é nativo a partir do Postgres 13.

-- Contas dos lojistas. O e-mail é guardado sempre em minúsculas.
CREATE TABLE IF NOT EXISTS usuarios (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text NOT NULL UNIQUE CHECK (email = lower(email)),
  criado_em  timestamptz NOT NULL DEFAULT now()
);

-- Códigos de login enviados por e-mail. Guardamos só o hash, nunca o código.
-- Não tem chave para usuarios: o código é pedido antes de a conta existir.
CREATE TABLE IF NOT EXISTS codigos_login (
  id           bigserial PRIMARY KEY,
  email        text NOT NULL,
  codigo_hash  text NOT NULL,
  expira_em    timestamptz NOT NULL,
  tentativas   int NOT NULL DEFAULT 0,
  usado_em     timestamptz,
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS codigos_login_email_idx ON codigos_login (email, criado_em DESC);

-- Sessões abertas. O cookie leva o token; o banco guarda só o hash dele,
-- assim um vazamento do banco não entrega sessões válidas.
CREATE TABLE IF NOT EXISTS sessoes (
  id          bigserial PRIMARY KEY,
  usuario_id  uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expira_em   timestamptz NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now()
);

-- Camada RAW de cada conta: o arquivo exatamente como foi enviado.
-- O conteúdo nunca é alterado; só pode ser apagado pelo dono (LGPD).
CREATE TABLE IF NOT EXISTS arquivos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  nome        text NOT NULL,
  tipo        text NOT NULL,              -- extensão: .md, .txt, .csv, .json, .pdf
  tamanho     int NOT NULL,               -- em bytes
  conteudo    bytea NOT NULL,
  status      text NOT NULL DEFAULT 'pendente'
              CHECK (status IN ('pendente', 'processando', 'pronto', 'erro')),
  erro        text,                       -- mensagem amigável quando status = 'erro'
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS arquivos_usuario_idx ON arquivos (usuario_id);

-- Camadas PROCESSED + INDEX: texto já mascarado e o embedding (768 números,
-- normalizados). Apagar o arquivo apaga os chunks dele (ON DELETE CASCADE).
-- usuario_id fica repetido aqui para a busca carregar os chunks da conta sem JOIN.
CREATE TABLE IF NOT EXISTS chunks (
  id          bigserial PRIMARY KEY,
  arquivo_id  uuid NOT NULL REFERENCES arquivos (id) ON DELETE CASCADE,
  usuario_id  uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  posicao     int NOT NULL,
  texto       text NOT NULL,
  embedding   real[] NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_usuario_idx ON chunks (usuario_id);

-- Histórico: uma conversa tem várias mensagens.
CREATE TABLE IF NOT EXISTS conversas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  titulo      text NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversas_usuario_idx ON conversas (usuario_id, criado_em DESC);

-- texto da pergunta é guardado JÁ MASCARADO (maskPii), como em todo o projeto.
CREATE TABLE IF NOT EXISTS mensagens (
  id           bigserial PRIMARY KEY,
  conversa_id  uuid NOT NULL REFERENCES conversas (id) ON DELETE CASCADE,
  papel        text NOT NULL CHECK (papel IN ('usuario', 'assistente')),
  texto        text NOT NULL,
  fontes       jsonb,                     -- só nas respostas do assistente
  uso          jsonb,                     -- tokens: { entrada, saida, total }
  criado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mensagens_conversa_idx ON mensagens (conversa_id, id);

-- Supabase: as tabelas do schema public ficam expostas na API REST automática
-- (Data API). Ligar o RLS sem criar nenhuma política bloqueia todo acesso por
-- ela. Nosso backend conecta como dono das tabelas (usuário postgres), que
-- ignora o RLS, então continua funcionando. Rodar de novo não causa erro.
ALTER TABLE usuarios      ENABLE ROW LEVEL SECURITY;
ALTER TABLE codigos_login ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessoes       ENABLE ROW LEVEL SECURITY;
ALTER TABLE arquivos      ENABLE ROW LEVEL SECURITY;
ALTER TABLE chunks        ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversas     ENABLE ROW LEVEL SECURITY;
ALTER TABLE mensagens     ENABLE ROW LEVEL SECURITY;
