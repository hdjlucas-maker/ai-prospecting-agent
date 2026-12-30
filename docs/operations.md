# Operação — Delta B2B

## Variáveis e secrets

### Cloudflare Worker

Configure estes secrets diretamente em **Cloudflare Worker → Settings → Variables and Secrets**:

- `N8N_WEBHOOK_SECRET`: segredo enviado pelo Worker ao webhook n8n.
- `N8N_CALLBACK_SECRET`: segredo exigido pelo callback interno do Worker.

Eles não precisam ser cadastrados no GitHub Actions. O pipeline não lê nem replica segredos do n8n; ele usa somente `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` para aplicar migrations e publicar o Worker.

Variável não secreta opcional:

- `N8N_WEBHOOK_URL`: padrão `https://n8n1.orderly.tec.br/webhook/prospect`.

### n8n

Configure no ambiente do n8n:

- `DELTA_WEBHOOK_SECRET`: mesmo valor de `N8N_WEBHOOK_SECRET`.
- `DELTA_CALLBACK_SECRET`: mesmo valor de `N8N_CALLBACK_SECRET`.

O workflow exportado lê essas variáveis em expressões. Se a instalação bloquear acesso a variáveis de ambiente em nós/expressões, habilite explicitamente o acesso de ambiente para esse workflow conforme a política da instância. Não inserir os valores nos arquivos JSON exportados.

## Workflow n8n

O arquivo versionado `n8n/workflows/prospeccao-delta.json` contém:
- validação do segredo recebido do Worker;
- o fluxo existente Serper → Groq → Airtable;
- callback autenticado para `/api/internal/n8n/callback`;
- retorno de lista vazia quando não há resultados.

A exportação no Git não altera automaticamente o workflow já ativo na instância n8n. Importe/atualize o workflow na instância e confira as credenciais Serper, Groq e Airtable existentes antes de ativá-lo. Não recrie credenciais nem troque IDs de base/tabela.

## D1 — migrations

Ordem versionada:
1. `0001_initial_schema.sql`
2. `0002_auth_rate_limits.sql`
3. `0003_tenant_integrity.sql`
4. `0004_tenant_actor_integrity.sql`
5. `0005_daily_quota_enforcement.sql`
6. `0006_tenant_update_guards.sql`

Em pushes para `main`, o comando `wrangler d1 migrations list` lista as migrations ainda não aplicadas. O job aplica somente as migrations pendentes. As migrations iniciais `0001` e `0002` usam `CREATE TABLE IF NOT EXISTS` e `CREATE INDEX IF NOT EXISTS`, preservando tabelas e índices já existentes; o histórico do Wrangler passa a registrar a aplicação para que as migrations seguintes sejam controladas normalmente.

O deploy automatizado requer os secrets GitHub `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`. O token precisa de permissões D1 Edit e Workers Scripts Edit. Os dois secrets de integração são configurados diretamente no Worker Cloudflare, conforme a seção acima. Depois do deploy, executar `/api/health` e os testes funcionais de cadastro, login, prospecção e callback.

Não recriar o banco e não executar SQL manualmente em produção. As migrations iniciais são idempotentes para permitir registrar a linha de base em um D1 já provisionado sem recriar nem apagar tabelas existentes.

## Rotas

- `GET /api/health`: saúde e conexão D1.
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`.
- `POST /api/prospect`: requer sessão e `Idempotency-Key`.
- `GET /api/prospect/:jobId`: consulta job e leads dentro do tenant da sessão.
- `POST /api/internal/n8n/callback`: exige `X-Delta-Callback-Secret`; o tenant é recuperado do job armazenado.

## Limitações ainda abertas

- Recuperação de senha e seleção de múltiplos tenants pertencem à Issue #1 e ainda não estão concluídas.
- A atualização do workflow na instância n8n depende do ambiente operacional; os secrets do Worker e do n8n já são configurados diretamente nos respectivos ambientes.
- A aplicação das migrations remotas e o deploy do Worker ainda precisam de validação no Cloudflare.
