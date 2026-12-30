# Delta B2B — Orderly

Aplicação de prospecção B2B com autenticação, isolamento por organização, Cloudflare Pages Functions, Cloudflare D1 e workflow n8n.

## Fluxo atual

1. O usuário entra em `/acesso.html` e recebe uma sessão segura.
2. A interface envia a busca para `POST /api/prospect`; a Pages Function encaminha a requisição ao roteador existente, que obtém usuário e tenant da sessão, nunca do corpo enviado pelo navegador.
3. O backend cria um `ExtractionJob` idempotente no D1 e chama o webhook n8n.
4. O n8n mantém o fluxo Serper Maps → Groq → Airtable.
5. Ao final, o n8n envia os resultados ao callback autenticado `/api/internal/n8n/callback`, que grava os leads no D1.
6. A interface consulta o estado do job e exibe os leads salvos no D1.

O endereço do webhook n8n e os contratos HTTP existentes permanecem inalterados. Airtable continua no workflow existente; D1 é a base de dados do produto.

## Stack

- Cloudflare Pages para publicação do conteúdo estático em `site/` e execução das Pages Functions em `functions/`.
- Cloudflare D1 (`delta-db`, binding `DB`).
- n8n para execução assíncrona.
- Serper Maps, Groq e Airtable como integrações do workflow.

## Configuração

Consulte [docs/operations.md](docs/operations.md) para configuração do projeto Pages, binding D1, secrets e operação manual.

O arquivo `.dev.vars.example` contém apenas nomes de variáveis e placeholders. Nunca versionar valores reais.

## D1 e migrations

Os arquivos SQL em `migrations/` são a fonte versionada do schema. A configuração Pages mantém o binding `DB`, o banco `delta-db`, seu identificador existente e o diretório de migrations. Esta alteração de arquitetura não executa migrations nem modifica dados.

Qualquer aplicação de migration remota exige conferência prévia do histórico e autorização específica. Não recriar o banco nem executar SQL destrutivo.

## Desenvolvimento e validação

Com Node.js 22:

- `node --test`
- `node --check src/index.js`
- `node --check src/auth.js`
- `node --check src/extraction-jobs.js`

Os testes de Pages Functions também devem ser executados com `node --test tests/pages-functions.integration.test.js`. A validação local não substitui testes de integração no ambiente Pages com D1 e secrets configurados.

## Publicação

A publicação será manual e somente após validação e autorização específica. Não há GitHub Actions, jobs ou workflows de deploy neste projeto.
