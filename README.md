# Delta B2B — Orderly

Aplicação de prospecção B2B com autenticação, isolamento por organização, Cloudflare Worker, Cloudflare D1 e workflow n8n.

## Fluxo atual

1. O usuário entra em `/acesso.html` e recebe uma sessão segura.
2. A interface envia a busca para `POST /api/prospect`; o Worker obtém usuário e tenant da sessão, nunca do corpo enviado pelo navegador.
3. O Worker cria um `ExtractionJob` idempotente no D1 e chama o webhook n8n.
4. O n8n mantém o fluxo Serper Maps → Groq → Airtable.
5. Ao final, o n8n envia os resultados ao callback autenticado do Worker, que grava os leads no D1.
6. A interface consulta o estado do job e exibe os leads salvos no D1.

Airtable permanece no fluxo existente durante a transição. O D1 passa a ser a base de dados do produto.

## Stack

- Cloudflare Worker e Static Assets.
- Cloudflare D1 (`delta-db`, binding `DB`).
- n8n para execução assíncrona.
- Serper Maps, Groq e Airtable como integrações do workflow.
- GitHub Actions para validação, testes, aplicação das migrations pendentes e deploy do Worker (com os secrets de acesso à Cloudflare).

## Configuração

Consulte [docs/operations.md](docs/operations.md) para secrets, variáveis do Worker/n8n e aplicação controlada das migrations.

O arquivo `.dev.vars.example` contém apenas nomes de variáveis e placeholders. Nunca versionar valores reais.

## Migrations

Arquivos SQL em `migrations/` são a fonte versionada do schema. Aplique somente após confirmar o banco remoto correto e conferir o histórico de migrations. Não executar a mesma migration manualmente se ela já estiver registrada.

## Desenvolvimento

Node.js 22:
- `node --test`
- `node --check src/index.js`
- `node --check src/auth.js`
- `node --check src/extraction-jobs.js`

O GitHub Actions valida o código e, em pushes para `main`, aplica migrations pendentes (as migrations iniciais usam criação condicional para preservar estruturas existentes) e publica o Worker. Os secrets do Worker usados na integração n8n são configurados diretamente no Cloudflare; o GitHub Actions não exige cópias desses valores.
