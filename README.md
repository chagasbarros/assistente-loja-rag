# Consta

Assistente de atendimento para lojas online. O nome vem da regra principal: ele só responde o que **consta** nos documentos da loja.

O lojista entra com o e-mail, envia os documentos da loja (política de troca, frete, garantia, FAQ…) e pergunta como um cliente perguntaria. As respostas usam **somente** esses documentos, citam o arquivo de onde vieram e, quando a informação não está lá, o assistente diz que não encontrou em vez de inventar.

Por baixo, é uma API em Node.js/TypeScript com **RAG** (*Retrieval-Augmented Generation*): primeiro busca os trechos dos documentos mais parecidos com a pergunta e depois pede ao Gemini que responda só com base neles.

Projeto de estudo: código simples, sem ORM, sem banco vetorial e sem frameworks de IA, para deixar cada etapa visível.

**Demo online:** <https://assistente-loja-rag.onrender.com> (plano gratuito do Render: se o site estiver parado, a primeira resposta pode levar de 30 a 60 segundos).

> **Versão de demonstração.** Os textos são processados pela API do Gemini no plano gratuito, em que o Google pode usar o conteúdo enviado para melhorar seus produtos. Não envie dados pessoais de clientes. Para uso com lojistas reais, use o plano pago do Gemini.

## Sumário

- [O que o produto faz](#o-que-o-produto-faz)
- [Como funciona](#como-funciona)
- [Como rodar](#como-rodar)
- [API](#api)
- [Avaliação](#avaliação)
- [Deploy no Render](#deploy-no-render)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Decisões de projeto](#decisões-de-projeto)
- [Limitações](#limitações)
- [Próximos passos](#próximos-passos)

## O que o produto faz

| Página | O que tem |
| --- | --- |
| `/` (landing) | Página de vendas: a dor que resolve, para quem é, como funciona, exemplos de uso para a equipe, planos, perguntas frequentes e uma **demonstração ao vivo** com uma loja fictícia (sem login). |
| `/entrar.html` | Login sem senha: a pessoa digita o e-mail, recebe um código de 6 dígitos e confirma. A conta é criada no primeiro acesso. |
| `/app.html` | Painel do lojista: envio de documentos com status de processamento, chat com os documentos da conta e histórico de conversas. |

Cada conta só enxerga os próprios documentos e conversas.

## Como funciona

```mermaid
flowchart TB
  subgraph navegador["Navegador"]
    landing["Landing + demo"]
    painel["Painel do lojista<br/>(conversas e documentos)"]
  end

  subgraph api["API Fastify (um processo só, também serve o frontend)"]
    auth["rotas/auth.ts<br/>código por e-mail + cookie de sessão"]
    arq["rotas/arquivos.ts<br/>upload → fila em memória"]
    ing["ingest-usuario.ts<br/>extrair → maskPii → chunkText → embedDocuments"]
    conv["rotas/conversas.ts<br/>pergunta + histórico"]
    rag["rag.ts<br/>maskPii → embedQuery → search top-4 → answer()"]
    demo["POST /perguntar<br/>(demo, sem login)"]
  end

  db[("Postgres no Supabase<br/>usuarios, sessoes, codigos_login,<br/>arquivos (raw), chunks (texto + embedding),<br/>conversas, mensagens")]
  lake["datalake/ (demo)<br/>raw → processed → index.json"]
  gem[("API do Gemini<br/>gemini-embedding-001<br/>gemini-3.5-flash-lite")]
  resend[("Resend<br/>e-mail com o código")]

  landing --> demo --> rag
  painel --> auth & arq & conv
  auth <--> db
  auth --> resend
  arq --> db
  arq --> ing --> db
  conv --> rag
  conv <--> db
  lake -. "carregado na subida" .-> rag
  ing <--> gem
  rag <--> gem
```

### Dados em camadas

O mesmo caminho de dados vale para a demo (pastas) e para as contas (tabelas):

| Camada | Demo (`datalake/`) | Contas (Postgres) |
| --- | --- | --- |
| **raw**: original, nunca alterado | `raw/` (no Git) | tabela `arquivos`, coluna `conteudo` |
| **processed**: texto em pedaços, sem dados pessoais | `processed/chunks.jsonl` | tabela `chunks`, coluna `texto` |
| **index**: vetores para a busca | `index/index.json` (gerado, fora do Git) | tabela `chunks`, coluna `embedding` |

Por que tudo no banco, e não em disco? No plano gratuito do Render o disco é **efêmero**: arquivos enviados sumiriam a cada deploy ou reinício.

### Passo a passo de uma pergunta

1. **Validação:** de 3 a 500 caracteres, depois de tirar espaços das pontas.
2. **Mascaramento:** CPF, e-mail e telefone viram `[CPF]`, `[EMAIL]` e `[TELEFONE]` **antes** de qualquer envio ao Gemini e antes de salvar no histórico.
3. **Embedding:** a pergunta vira um vetor de 768 números (`gemini-embedding-001`).
4. **Busca:** o vetor é comparado com todos os trechos da conta (ou da demo) por similaridade de cosseno; os 4 mais parecidos são escolhidos.
5. **Resposta:** os 4 trechos vão para o Gemini dentro de `<contexto>`, com um system prompt que manda responder só com base neles e citar o trecho usado (`[1]`, `[2]`…).
6. **Histórico** (só no painel): pergunta mascarada e resposta são gravadas juntas, numa transação, depois que o Gemini responde.

### Envio de documentos

1. O arquivo chega por `multipart/form-data` e é validado (formato, tamanho, limites da conta) antes de ser gravado.
2. A API responde **202** na hora e o arquivo entra numa **fila em memória**, processada um de cada vez para não estourar o limite por minuto do Gemini.
3. O texto é extraído (inclusive de PDF), mascarado, dividido em trechos de ~1.800 caracteres e transformado em vetores em lotes de 16.
4. Os trechos são gravados numa transação e o arquivo fica `pronto`. Se algo falha, ele fica com status `erro` e uma mensagem legível.

**Limites** (em `src/limites.ts`):

| Limite | Valor | Por quê |
| --- | --- | --- |
| Tamanho por arquivo | 2 MB | Um PDF de 2 MB costuma ter de 20 a 60 páginas; políticas de loja raramente passam de algumas centenas de KB. |
| Texto extraído por arquivo | 300 mil caracteres | É o que custa: ~170 trechos, ~11 chamadas de embedding. |
| Por conta | 20 arquivos e 10 MB | ~1.000 trechos: a busca em memória continua instantânea. |
| Formatos | `.md`, `.txt`, `.csv`, `.json`, `.pdf` | PDF escaneado (só imagem) é recusado: não há OCR. |

## Como rodar

### Pré-requisitos

- [Node.js](https://nodejs.org/) **20.6 ou mais novo** (testado no Node 24). Confira com `node --version`.
- Uma chave da API do Gemini, gerada de graça no [Google AI Studio](https://aistudio.google.com/apikey).
- Um projeto gratuito no [Supabase](https://supabase.com) (o banco Postgres).
- Opcional: uma conta no [Resend](https://resend.com) para enviar o código de login por e-mail. Sem ela, em desenvolvimento o código aparece no terminal.

### 1. Instalar as dependências

```bash
npm install
npm --prefix web install
```

O npm pode avisar que bloqueou scripts de pós-instalação (`esbuild`, `protobufjs`). Pode ignorar: o projeto funciona sem eles.

### 2. Criar o banco no Supabase

1. Crie um projeto no Supabase e guarde a senha do banco. Use só letras e números: `@`, `#`, `/`, `:` e `?` quebram a URL de conexão.
2. Em **Connect**, escolha **Session pooler** e copie a string de conexão. A conexão direta do plano gratuito é só IPv6 e não funciona no Render.
3. O certificado do Supabase já está no repositório em `db/supabase-ca.crt`. Se você usar outro projeto e a conexão falhar com erro de certificado, baixe o seu em **Project Settings → Database → SSL Configuration → Download certificate** e substitua o arquivo.

### 3. Configurar o `.env`

```bash
cp .env.example .env          # Linux/macOS/Git Bash
copy .env.example .env        # CMD ou PowerShell no Windows
```

| Variável | O que colocar |
| --- | --- |
| `GEMINI_API_KEY` | sua chave do Gemini |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `DATABASE_URL` | a string do Session pooler, com a senha no lugar de `[YOUR-PASSWORD]` (sem os colchetes) |
| `CODIGO_SEGREDO` | um valor aleatório longo (veja abaixo) |
| `RESEND_API_KEY` | opcional em desenvolvimento |
| `EMAIL_FROM` | `onboarding@resend.dev` ou um remetente do seu domínio verificado no Resend |

O `CODIGO_SEGREDO` é usado para guardar no banco só o *hash* dos códigos de login e dos tokens de sessão. Gere e acrescente ao `.env` sem que ele apareça na tela:

```bash
node -e "require('fs').appendFileSync('.env', '\nCODIGO_SEGREDO=' + require('crypto').randomBytes(32).toString('hex') + '\n')"
```

O `.env` está no `.gitignore`: ele nunca deve ir para o Git.

### 4. Criar as tabelas

```bash
npm run db:migrate
```

Saída esperada: `Tabelas: arquivos, chunks, codigos_login, conversas, mensagens, sessoes, usuarios`. Pode rodar de novo sem problema.

### 5. Preparar a demo

```bash
npm run ingest      # datalake/raw -> processed/chunks.jsonl   (não usa a API)
npm run index       # processed -> index/index.json            (usa a API de embeddings)
```

### 6. Subir tudo

Em dois terminais:

```bash
npm run dev         # API em http://localhost:3000
npm run web:dev     # frontend em http://localhost:5173 (repassa /api, /perguntar e /saude para a API)
```

Abra **http://localhost:5173**. Para entrar, sem `RESEND_API_KEY` o código aparece no terminal da API como `[DEV] RESEND_API_KEY ausente. Código de login: 123456`.

### Conferir que está tudo certo

```bash
npm run typecheck   # tipos do backend
npm test            # testes das funções puras (não usa APIs nem banco)
npm run web:build   # tipos e build do frontend
```

### Modo produção local

Em produção não há Vite: a própria API entrega as páginas de `web/dist`.

```bash
npm run web:build
npm run dev         # agora http://localhost:3000 abre a landing
```

### Problemas comuns

| Sintoma | Causa provável | Solução |
| --- | --- | --- |
| `Defina DATABASE_URL no .env` | Faltou a variável | Passo 3 |
| `password authentication failed` | Senha errada ou com caracteres especiais na URL | Redefina a senha no Supabase só com letras e números |
| `self-signed certificate in certificate chain` | `db/supabase-ca.crt` não é o certificado do seu projeto | Baixe o certificado do seu projeto (passo 2.3) |
| `Defina CODIGO_SEGREDO no .env com pelo menos 32 caracteres` | Faltou o segredo | Comando do passo 3 |
| "Não foi possível enviar o e-mail" | Chave do Resend errada, ou `onboarding@resend.dev` enviando para um e-mail que não é o da sua conta Resend | Confira a chave ou verifique um domínio no Resend |
| `npm run index` mostra `ModelError ... (status 400)` | Chave do Gemini inválida | Confira `GEMINI_API_KEY` |
| `status 429` ou API respondendo `503` | Limite por minuto ou cota diária do Gemini | Espere; a cota diária volta em horas |
| `npm run dev` termina com `Índice não encontrado` | Faltou preparar a demo | Passo 5 |
| `EADDRINUSE` | A porta já está em uso | Feche a outra instância |
| `node: bad option: --env-file` | Node mais antigo que 20.6 | Atualize o Node |

### Todos os comandos

| Comando | O que faz | Usa |
| --- | --- | --- |
| `npm run db:migrate` | Cria/confere as tabelas (`db/schema.sql`) | Banco |
| `npm run ingest` | Demo: `raw/` → `processed/chunks.jsonl` | Nada |
| `npm run index` | Demo: `processed/` → `index/index.json` | Gemini |
| `npm run dev` | API em `localhost:3000` | Gemini, banco, Resend |
| `npm run eval` | Roda as 10 perguntas de `eval/perguntas.json` na demo | Gemini |
| `npm run typecheck` | `tsc --noEmit` | Nada |
| `npm test` | Testes com vitest | Nada |
| `npm run web:dev` | Frontend em `localhost:5173` (precisa da API) | Via API |
| `npm run web:build` | Typecheck e build do frontend em `web/dist` | Nada |
| `npm run build` | Produção: migração + frontend + índice da demo (variáveis do ambiente, não do `.env`) | Banco, Gemini |
| `npm start` | Produção: API + páginas, porta da variável `PORT` | Tudo |

## API

Todas as respostas de erro têm o formato `{ "erro": "mensagem para o usuário" }`, sem detalhes internos. As rotas `/api/*` (menos `/api/auth/codigo` e `/api/auth/entrar`) exigem o cookie de sessão; sem ele respondem **401**.

### Demo (sem login)

| Rota | Entrada | Saída |
| --- | --- | --- |
| `POST /perguntar` | `{ "pergunta": string }` (3 a 500 caracteres) | `{ resposta, fontes, uso }` |
| `GET /saude` | — | `{ "ok": true }` |

```bash
curl -s localhost:3000/perguntar -H "content-type: application/json" \
  -d '{"pergunta":"Em quantos dias posso trocar um produto?"}'
```

```json
{
  "resposta": "Você pode solicitar a troca de um produto em até **30 dias corridos** contados a partir da data de recebimento do pedido [1].",
  "fontes": [
    { "trecho": 1, "arquivo": "politica-troca.md", "score": 0.771 },
    { "trecho": 2, "arquivo": "garantia.md", "score": 0.716 },
    { "trecho": 3, "arquivo": "politica-troca.md", "score": 0.709 },
    { "trecho": 4, "arquivo": "tickets.json", "score": 0.705 }
  ],
  "uso": { "entrada": 1587, "saida": 31, "total": 1618 }
}
```

- `fontes`: os 4 trechos enviados ao modelo; o `[1]` da resposta é o `trecho`. `score` é a similaridade de cosseno (quanto maior, mais parecido).
- `uso`: tokens de entrada, de saída e o total (inclui o "raciocínio" do modelo; é o número que importa para custo).
- Sem resposta nos documentos: `"resposta": "Não encontrei essa informação nos documentos da loja."`.

### Login

| Rota | Entrada | Saída |
| --- | --- | --- |
| `POST /api/auth/codigo` | `{ "email" }` | `{ "ok": true }` (a mesma resposta exista a conta ou não); 429 se pedir mais de 1 por minuto ou 5 por hora |
| `POST /api/auth/entrar` | `{ "email", "codigo" }` | `{ "ok": true }` + cookie `sessao` (`httpOnly`, `sameSite=lax`, `secure` em produção, 30 dias); 400 se o código estiver errado, expirado (10 min), já usado ou após 5 tentativas |
| `GET /api/eu` | — | `{ "email" }` |
| `POST /api/auth/sair` | — | `{ "ok": true }` e apaga a sessão |

### Documentos

| Rota | Entrada | Saída |
| --- | --- | --- |
| `POST /api/arquivos` | `multipart/form-data` com um arquivo | **202** `{ id, nome, status: "pendente" }`; 409 nome repetido ou 20 arquivos; 413 acima de 2 MB ou de 10 MB na conta; 415 formato não aceito |
| `GET /api/arquivos` | — | `{ arquivos: [{ id, nome, tamanho, status, erro, chunks }], uso, limites }` |
| `DELETE /api/arquivos/:id` | — | `{ "ok": true }`; 404 se não existir ou for de outra conta |

`status`: `pendente` → `processando` → `pronto` ou `erro`.

### Conversas

| Rota | Entrada | Saída |
| --- | --- | --- |
| `POST /api/conversas/perguntar` | `{ "pergunta" }` | cria uma conversa: `{ conversaId, pergunta, resposta, fontes, uso }`; 409 se a conta ainda não tem documento pronto |
| `POST /api/conversas/:id/perguntar` | `{ "pergunta" }` | continua a conversa, mesma saída |
| `GET /api/conversas` | — | `{ conversas: [{ id, titulo, criado_em, atualizado_em }] }` |
| `GET /api/conversas/:id` | — | `{ id, titulo, mensagens: [{ papel, texto, fontes, uso }] }` |
| `DELETE /api/conversas/:id` | — | `{ "ok": true }` |

A `pergunta` devolvida é a versão mascarada, igual à que ficou salva.

### Erros do modelo

| Situação | Status | Corpo |
| --- | --- | --- |
| Limite ou cota do Gemini (429) | 503 + `retry-after: 30` | `{ "erro": "Muitas requisições. Tente novamente em instantes." }` |
| Outra falha do Gemini (chave inválida, timeout de 60 s) | 502 | `{ "erro": "Falha ao consultar o modelo." }` |
| JSON malformado | 400 | `{ "erro": "Requisição inválida." }` |
| Erro inesperado | 500 | `{ "erro": "Erro interno." }` |

### Logs

Nunca são logados: o texto da pergunta, e-mails, códigos de login, tokens, nomes de arquivos nem a `DATABASE_URL`. Após cada resposta, a API loga só tokens e arquivos usados:

```json
{"level":30,"tokens":{"entrada":1587,"saida":31,"total":1618},"arquivos":["politica-troca.md","garantia.md","tickets.json"],"msg":"pergunta respondida"}
```

## Avaliação

`npm run eval` passa as 10 perguntas de [`eval/perguntas.json`](eval/perguntas.json) pelo fluxo completo (busca + Gemini) usando os documentos da demo:

- **8 perguntas com resposta nos documentos:** acerta se a resposta contém o trecho esperado (ex.: `"30 dias"`, `"19,90"`), sem diferenciar maiúsculas.
- **2 perguntas sem resposta** (gift card e loja física, que ficaram de fora dos documentos de propósito): acerta se a resposta contém "não encontrei".

| Data | Modelo | Com resposta (meta 7+/8) | Recusas corretas (meta 2/2) | Total | Tokens médios |
| --- | --- | --- | --- | --- | --- |
| 1/12/2026 | `gemini-3.5-flash-lite` | 8/8 | 2/2 | 10/10 | 1674 |
| 5/11/2026 | `gemini-3.5-flash-lite` | 8/8 | 2/2 | 10/10 | 1675 |

**Por que só um modelo?** O `flash-lite` já passou das metas, é o mais barato e rápido, e trocar de modelo é o **último** passo quando uma pergunta falha (depois de ajustar trechos, `k` e prompt). O `gemini-3.8-flash` no plano gratuito tinha cota de 20 requisições/dia e ficou indisponível por sobrecarga nas tentativas de 5 e 6/11/2026. Para comparar mesmo assim:

```bash
GEMINI_MODEL=gemini-3.8-flash npm run eval                       # Bash
$env:GEMINI_MODEL="gemini-3.8-flash"; npm run eval               # PowerShell
```

Se uma pergunta falhar, investigue nesta ordem: o trecho certo veio no top-4 (`fontes`)? Ajuste tamanho do trecho, sobreposição e `k`. Depois o system prompt. Só então teste outro modelo.

## Deploy no Render

Um único *Web Service* roda a API e entrega as páginas (mesma origem: sem CORS e com o cookie de sessão funcionando).

1. No Render: **New → Web Service** e escolha o repositório.
2. Preencha:

   | Campo | Valor |
   | --- | --- |
   | Runtime | Node |
   | Build Command | `npm ci && npm run build` |
   | Start Command | `npm start` |
   | Health Check Path | `/saude` |
   | Instance Type | Free |

3. Em **Environment**, crie as variáveis (nunca no código nem no Git):

   | Variável | Valor |
   | --- | --- |
   | `GEMINI_API_KEY` | sua chave |
   | `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
   | `DATABASE_URL` | a mesma string do Session pooler |
   | `CODIGO_SEGREDO` | um valor aleatório **diferente** do de desenvolvimento |
   | `RESEND_API_KEY` | sua chave do Resend (**obrigatória** em produção: sem ela ninguém consegue entrar) |
   | `EMAIL_FROM` | remetente de um domínio verificado no Resend (ex.: `Consta <nao-responda@mail.seudominio.com.br>`) |
   | `NODE_ENV` | `production` |
   | `NODE_VERSION` | `24` |

4. Clique em **Deploy**. Cada `git push` na `main` gera um novo deploy.

O que acontece no build e por quê:

- **Migração primeiro.** `npm run build` começa criando/conferindo as tabelas. Se o banco estiver inacessível, o deploy falha logo, em vez de subir um site quebrado.
- **Índice da demo no build.** `datalake/index` fica fora do Git, então o build gera os embeddings da demo (uma chamada à API por deploy).
- **`NODE_ENV=production`** liga o `secure` do cookie e impede que o código de login vá para o log. Com ele o npm pula as `devDependencies`; por isso o build instala as do frontend com `npm --prefix web ci --include=dev` (o Vite é uma delas).
- **Sem `.env` em produção.** `npm start` e `npm run build` não usam `--env-file`; as variáveis vêm do painel.

**E-mail em produção:** o Resend só envia com remetente de um domínio verificado. Sem domínio, `onboarding@resend.dev` só entrega para o e-mail da sua conta Resend. Para verificar um domínio, cadastre no DNS os registros que o Resend mostra (DKIM, SPF e MX). Use um subdomínio, como `mail.seudominio.com.br`, para não misturar com o e-mail principal do domínio.

**Plano gratuito do Render:** o serviço "dorme" após ~15 minutos sem acessos, e a primeira resposta depois disso pode levar de 30 a 60 segundos.

## Estrutura do projeto

```text
datalake/                 demo (loja fictícia)
  raw/                    documentos originais
  processed/              chunks.jsonl
  index/                  index.json (gerado, fora do Git)
db/
  schema.sql              tabelas (IF NOT EXISTS + RLS)
  supabase-ca.crt         certificado raiz do Supabase (público)
eval/
  perguntas.json          casos da avaliação
src/
  server.ts               Fastify: registra plugins e rotas, trata erros
  db.ts                   Pool do pg com TLS validado, query(), transacao()
  migrate.ts              executa db/schema.sql
  auth.ts                 código e token de login (funções puras)
  email.ts                envio do código pelo Resend
  erros.ts                ErroHttp(status, mensagem)
  rotas/auth.ts           /api/auth/*, /api/eu, exigirLogin
  rotas/arquivos.ts       /api/arquivos
  rotas/conversas.ts      /api/conversas
  extract.ts              texto de .md .txt .csv .json .pdf
  limites.ts              limites de upload
  ingest.ts               demo: raw/ -> processed/
  ingest-usuario.ts       contas: arquivo -> trechos + embeddings (fila em memória)
  build-index.ts          demo: processed/ -> index/
  chunk.ts                chunkText()
  pii.ts                  maskPii()
  retry.ts                withRetry() e ModelError
  embeddings.ts           embedDocuments(), embedQuery()   (fala com o Gemini)
  llm.ts                  answer()                         (fala com o Gemini)
  store.ts                índice da demo e search()
  indice-usuario.ts       índice de cada conta, com cache
  rag.ts                  ask(): máscara + embedding + busca + resposta
  eval.ts                 avaliação
tests/                    chunk, pii, auth e extract (+ fixtures/politica.pdf)
web/                      frontend (Vite multipágina + TypeScript, sem framework)
  index.html              landing com a demo
  entrar.html             login
  app.html                painel
  src/comum.ts            chamadas à API e peças do chat
  src/{landing,demo,entrar,app}.ts
  src/style.css           tema claro/escuro, funciona no celular
```

Só `embeddings.ts` e `llm.ts` falam com o Gemini. Trocar de provedor de IA exige mexer só nesses dois arquivos.

## Decisões de projeto

- **Login sem senha.** Um código de 6 dígitos por e-mail, válido por 10 minutos, com 5 tentativas e uso único. No banco ficam só *hashes* (HMAC-SHA256 com `CODIGO_SEGREDO`) do código e do token de sessão: quem copiar o banco não consegue testar os códigos nem usar as sessões.
- **Isolamento por conta.** Toda consulta a dados de conta filtra pelo `usuario_id` da sessão; tentar abrir algo de outra conta responde 404, como se não existisse.
- **Supabase só como banco.** Acesso pelo `pg` com SQL escrito à mão e sempre com parâmetros (`$1`, `$2`…). RLS ligado em todas as tabelas, sem políticas, para fechar a API REST automática do Supabase. Conexão com TLS e certificado validado.
- **Sem banco vetorial.** Os vetores ficam numa coluna `real[]`; a busca compara a pergunta com todos os trechos da conta em memória. Para alguns milhares de trechos é rápido e fácil de entender. O índice de cada conta fica em cache (até 20 contas) e é renovado quando um arquivo fica pronto ou é apagado.
- **Vetores normalizados (norma 1).** O produto escalar já é a similaridade de cosseno.
- **Trechos de ~1.800 caracteres (~500 tokens) com 200 de sobreposição**, cortados de preferência no fim de um parágrafo.
- **Dados pessoais mascarados** na ingestão e na pergunta, antes de ir para o Gemini e para o histórico.
- **Uma única camada de retry.** `withRetry()` repete em 429 (limite por minuto), 500 e 503, esperando 1 s, 2 s e 4 s; o retry interno do SDK fica desligado. 429 de **cota diária** não é repetido.
- **Limite de 60 s por chamada de texto**, para um modelo sobrecarregado não deixar o cliente esperando para sempre.
- **Frase fixa para "não sei"**, que permite verificar recusas automaticamente na avaliação.
- **Frontend sem `innerHTML`** para texto do modelo, do usuário ou da API: tudo entra por `textContent`, o que evita XSS.

## Limitações

- **Mascaramento por regex.** Pega CPF, e-mail e telefone em formatos comuns, mas não nomes, endereços, RG ou cartões.
- **Sempre envia 4 trechos**, sem nota mínima de similaridade: quem decide recusar é o Gemini.
- **Histórico só exibido.** Cada pergunta é respondida sozinha; o assistente não usa as mensagens anteriores ("e para eletrônicos?" não é entendido no contexto).
- **Fila em memória.** Um arquivo que estava sendo processado quando o servidor reiniciou vira `erro` e precisa ser enviado de novo.
- **Limites por e-mail, não por IP.** Alguém pode pedir códigos para muitos e-mails diferentes e gastar a cota do Resend; também não há limite de perguntas por conta, e a cota do Gemini é uma só para todas as contas.
- **Sem limpeza automática** de códigos e sessões vencidos.
- **Avaliação simples:** 10 perguntas conferidas por substring, só na demo.
- **Plano gratuito do Gemini:** cotas pequenas, sobrecarga ocasional e uso dos dados enviados pelo Google.

## Próximos passos

- Limite de requisições por IP e por conta (`@fastify/rate-limit`).
- Widget para colocar o chat no site da loja (o plano "Pro" da landing).
- Usar o histórico na resposta (`previous_interaction_id`).
- Respostas em streaming (SSE).
- pgvector, para buscar no banco em vez de carregar os vetores na memória.
- Fila de processamento persistente.
- Limpeza periódica de códigos e sessões vencidos.
- Pagamento para o plano Pro.
- Gemini como juiz na avaliação e uma avaliação também para documentos enviados por contas.
