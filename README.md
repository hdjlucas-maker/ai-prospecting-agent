# Delta B2B — Orderly

Aplicação de prospecção B2B com autenticação, isolamento por organização, Cloudflare D1 e workflow n8n.

## Estado da hospedagem

A configuração anterior do Cloudflare Worker + Static Assets foi preservada em `wrangler.toml`. Ela mantém o entry point `src/index.js`, o binding D1 `DB` e o binding de assets `ASSETS`.

O destino aprovado para a migração é Cloudflare Pages + Functions. Sua configuração fica isolada em `wrangler.pages.toml`, com as Functions em `functions/` e os arquivos estáticos em `site/`.

A mudança para Pages só estará concluída depois que o projeto Pages for criado ou confirmado, receber o binding D1 e os secrets necessários, for publicado e passar pelos testes de produção. Até essa validação, não remover a configuração do Worker nem alterar o domínio de produção.

## Fluxo da aplicação

1. O usuário entra em `/acesso.html` e recebe uma sessão segura.
2. A interface envia a busca para `POST /api/prospect`; o backend obtém usuário e tenant da sessão, nunca do corpo enviado pelo navegador.
3. O backend cria um `ExtractionJob` idempotente no D1 e chama o webhook n8n.
4. O n8n mantém o fluxo Serper Maps → Groq → Airtable.
5. Ao final, o n8n envia os resultados ao callback autenticado `/api/internal/n8n/callback`, que grava os leads no D1.
6. A interface consulta o estado do job e exibe os leads salvos no D1.

O endereço do webhook, os contratos HTTP, os dados D1, as migrations e o workflow n8n devem permanecer preservados durante a troca da camada de hospedagem.

## Stack

- Cloudflare Pages + Functions como destino da migração.
- Cloudflare Worker + Static Assets preservado temporariamente para não perder a configuração anterior.
- Cloudflare D1 (`delta-db`, binding `DB`).
- n8n para execução assíncrona.
- Serper Maps, Groq e Airtable como integrações do workflow existente.

## Configuração

Consulte [docs/operations.md](docs/operations.md) para a configuração Pages, bindings, secrets e publicação manual.

O arquivo `.dev.vars.example` contém apenas nomes de variáveis e placeholders. Nunca versionar valores reais.

## D1 e migrations

Os arquivos SQL em `migrations/` são a fonte versionada do schema. A configuração Pages mantém o binding `DB`, o banco `delta-db`, seu identificador existente e o diretório de migrations. A migração de hospedagem não executa migrations nem modifica dados.

Qualquer aplicação de migration remota exige conferência prévia do histórico e autorização específica. Não recriar o banco nem executar SQL destrutivo.

## Desenvolvimento e validação

Com Node.js 22:

- `node --test`
- `node --check src/index.js`
- `node --check src/auth.js`
- `node --check src/extraction-jobs.js`
- `node --test tests/pages-functions.integration.test.js`

A validação local não substitui os testes no ambiente Pages com D1 e secrets configurados.

## Publicação Pages

A publicação deve ser manual, via Wrangler, a partir da raiz do repositório, usando `wrangler.pages.toml`. Não usar o upload manual pelo navegador para a pasta `functions/`; a compilação das Pages Functions deve ser feita pelo Wrangler.

O projeto Pages deve usar Direct Upload/manual. Caso já exista um projeto Pages ligado ao Git, desative os deploys automáticos de produção e preview antes de continuar. Não alterar DNS nem remover o Worker antes de validar a nova publicação.
