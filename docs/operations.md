# Operação — Delta B2B

## Cloudflare Pages

O projeto utiliza Pages para servir os arquivos estáticos de `site/` e executar as funções de `functions/`.

A configuração versionada em `wrangler.toml` define:
- nome do projeto: `delta-orderly`;
- diretório de publicação: `./site`;
- binding D1: `DB`;
- banco existente: `delta-db`;
- identificador D1 já provisionado;
- diretório de migrations: `migrations`.

No painel Cloudflare Pages, confirme que o projeto está associado ao repositório correto e que o diretório de saída é `site`. Em **Settings → Functions → D1 database bindings**, o binding deve se chamar exatamente `DB` e apontar para o banco existente `delta-db`. Não crie outro banco para esta migração.

## Variáveis e secrets do Pages

Configure no projeto Pages, em **Settings → Variables and Secrets**, os valores necessários para os ambientes de produção e preview, conforme a política operacional:

- `N8N_WEBHOOK_SECRET`: segredo enviado pelo backend ao webhook n8n.
- `N8N_CALLBACK_SECRET`: segredo exigido pelo callback interno do n8n.

Variável não secreta opcional:
- `N8N_WEBHOOK_URL`: padrão `https://n8n1.orderly.tec.br/webhook/prospect`.

Não copie valores reais para o Git, documentação, arquivos de exemplo ou logs. Não altere nem rotacione os secrets existentes durante a migração sem uma etapa aprovada específica.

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

Antes de qualquer publicação:
1. Validar a configuração Pages e a resolução das rotas específicas e catch-all.
2. Executar os testes automatizados existentes e os novos testes de Pages Functions.
3. Validar localmente o binding D1 e as variáveis sem tocar nos dados de produção.
4. Conferir no painel Pages o binding `DB`, secrets e domínio.
5. Executar testes funcionais controlados de saúde, cadastro/login, prospecção, consulta de job e callback, com autorização para cada teste que possa gravar dados.

A publicação é manual e depende de autorização específica. Não existem GitHub Actions, jobs ou workflows de deploy neste projeto. Esta etapa não publica em produção.
