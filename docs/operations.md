# Operação — Delta B2B

## Configuração existente do Worker

A configuração original do Worker + Static Assets está preservada em `wrangler.toml`. Ela mantém:
- entry point `src/index.js`;
- binding D1 `DB` apontado para `delta-db`;
- binding de arquivos estáticos `ASSETS` para `./site`;
- execução do Worker primeiro nas rotas `/api/*`.

Não substituir esse arquivo pela configuração Pages enquanto a nova publicação não estiver validada.

## Cloudflare Pages — destino da migração

A configuração Pages fica em `wrangler.pages.toml`:
- nome planejado do projeto: `delta-orderly`;
- diretório de publicação: `./site`;
- binding D1: `DB`;
- banco existente: `delta-db`;
- identificador D1 já provisionado;
- diretório de migrations: `migrations`.

As Pages Functions ficam em `functions/`. Para enviá-las, rode Wrangler a partir da raiz do repositório; o upload manual pelo navegador não compila essa pasta.

### Publicação manual com Wrangler

Primeiro confirme se o projeto Pages já existe:

```bash
npx wrangler pages project list --config wrangler.pages.toml
```

Somente se não existir um projeto Pages chamado `delta-orderly`, crie um projeto de Direct Upload:

```bash
npx wrangler pages project create delta-orderly --production-branch main --config wrangler.pages.toml
```

Depois publique a partir da raiz do repositório:

```bash
npx wrangler pages deploy ./site --project-name delta-orderly --config wrangler.pages.toml
```

A pasta `functions/` será incluída porque o comando é executado na raiz do projeto. Não executar o comando antes de confirmar o projeto de destino e o binding D1.

Se o projeto Pages já estiver conectado ao Git, não o recrie. Em **Settings → Build → Branch control**, desative os deploys automáticos de produção e previews antes de continuar o fluxo manual.

## Bindings, variáveis e secrets Pages

No projeto Pages, o binding D1 deve se chamar exatamente `DB` e apontar para o banco existente `delta-db`. A configuração versionada também declara esse binding em `wrangler.pages.toml`.

Configure para Produção e Preview, conforme o ambiente:

- `N8N_WEBHOOK_SECRET`: segredo enviado pelo backend ao webhook n8n.
- `N8N_CALLBACK_SECRET`: segredo exigido pelo callback interno do n8n.

Variável não secreta opcional:
- `N8N_WEBHOOK_URL`: padrão `https://n8n1.orderly.tec.br/webhook/prospect`.

Não copie valores reais para o Git, documentação, arquivos de exemplo ou logs. Não altere nem rotacione secrets existentes durante a migração sem autorização específica.

## n8n

O workflow existente permanece em `n8n/workflows/prospeccao-delta.json` e não precisa ser reconfigurado para a troca de hospedagem.

O ambiente n8n mantém:
- `DELTA_WEBHOOK_SECRET`: mesmo valor de `N8N_WEBHOOK_SECRET`.
- `DELTA_CALLBACK_SECRET`: mesmo valor de `N8N_CALLBACK_SECRET`.

O fluxo permanece Serper → Groq → Airtable → callback `/api/internal/n8n/callback`. O endereço público do callback não muda. Não recrie credenciais, não troque IDs de base/tabela e não importe novamente o workflow como parte desta migração.

## D1 e migrations

Migrations versionadas, na ordem:
1. `0001_initial_schema.sql`
2. `0002_auth_rate_limits.sql`
3. `0003_tenant_integrity.sql`
4. `0004_tenant_actor_integrity.sql`
5. `0005_daily_quota_enforcement.sql`
6. `0006_tenant_update_guards.sql`

A mudança para Pages não exige alteração nem reaplicação dessas migrations. Não recrie o banco, não apague tabelas e não execute SQL manualmente em produção.

Qualquer operação futura de migration remota exige primeiro consultar o histórico do banco correto, apresentar o plano e receber autorização específica. Nenhuma migration é executada por esta etapa.

## Rotas preservadas

- `GET /api/health`: saúde e conexão D1.
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`.
- `POST /api/prospect`: requer sessão e `Idempotency-Key`.
- `GET /api/prospect/:jobId`: consulta job e leads dentro do tenant da sessão.
- `POST /api/internal/n8n/callback`: exige `X-Delta-Callback-Secret`; o tenant é recuperado do job armazenado.

## Validação antes de publicar

Antes de trocar o tráfego para Pages:
1. Validar a configuração Pages e a resolução das rotas específicas e catch-all.
2. Executar os testes automatizados existentes e os testes de Pages Functions.
3. Validar localmente o binding D1 e as variáveis sem tocar nos dados de produção.
4. Conferir binding `DB`, secrets e domínio no projeto Pages.
5. Executar testes funcionais controlados de saúde, cadastro/login, prospecção, consulta de job e callback, com autorização para cada teste que possa gravar dados.

Não alterar DNS nem remover o Worker antes de os testes de produção passarem. Esta configuração não executa migrations, não altera D1 e não modifica o workflow n8n.
