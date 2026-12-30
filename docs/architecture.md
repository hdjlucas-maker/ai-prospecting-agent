# Arquitetura — Delta B2B

## Hospedagem e transição

- O código de aplicação permanece em `src/index.js`.
- A configuração anterior do Cloudflare Worker + Static Assets está preservada em `wrangler.toml`, incluindo o binding D1 `DB` e o binding `ASSETS`.
- O destino aprovado é Cloudflare Pages + Functions, configurado separadamente em `wrangler.pages.toml`.
- `functions/api/health.js` atende `GET /api/health`.
- `functions/api/[[path]].js` encaminha as demais rotas sob `/api/*` ao roteador existente.
- Os arquivos estáticos continuam em `site/`.

A alteração de hospedagem não muda os contratos de API, o schema D1, os dados, as migrations ou o workflow n8n. A troca de tráfego e a remoção do Worker só podem ocorrer depois de validar o Pages em produção.

## Identidade e isolamento

- O tenant ativo deve ser obtido da sessão autenticada no servidor.
- Um `tenant_id` enviado pelo navegador nunca é autoridade de acesso.
- Cada leitura ou escrita de entidade tenant-scoped deve incluir o tenant da sessão na consulta.
- Relações entre entidades devem validar que os registros relacionados pertencem ao mesmo tenant.
- A associação usuário/tenant é validada por `tenant_users`.
- IDs imprevisíveis não substituem autorização.

## ExtractionJob e idempotência

- Cada solicitação aceita deve gerar um `extraction_jobs` com `tenant_id`, solicitante e `idempotency_key`.
- A chave é única por tenant, conforme `UNIQUE(tenant_id, idempotency_key)`.
- Repetições do mesmo evento devem retornar/consultar o job existente; não devem criar nova execução nem duplicar leads.
- O estado do job é persistido: `queued`, `processing`, `completed` ou `failed`.
- O backend envia identificador do job e parâmetros da busca ao n8n. O navegador não define o tenant.
- O callback autenticado valida o job no D1 antes de persistir resultados.

## Limite inicial

O limite é por organização e por dia UTC:
- no máximo 1 solicitação de prospecção por dia;
- no máximo 10 leads persistidos por dia.

A reserva de cota deve ser atômica no D1. Não usar uma consulta seguida de escrita sem transação/condição, pois duas requisições simultâneas poderiam ultrapassar o limite.

## Segredos

Credenciais Serper, Groq, Airtable, chaves de sessão e tokens ficam em credenciais do n8n ou secrets/variáveis protegidas do ambiente Pages. Nunca versionar valores reais. Arquivos de exemplo sem segredos reais permanecem no Git.

## Testes

- Unitários: normalização de telefone brasileiro e construção de URL WhatsApp.
- Integração D1/SQLite compatível: relações entre tenants, sessões, jobs, leads, interações, follow-ups e cotas.
- Pipeline: repetir a mesma chave de idempotência não duplica o job.
- Pages Functions: validar o encaminhamento ao roteador existente e respostas de erro sem depender de Static Assets.
- Nenhuma rota de lead pode confiar em `tenant_id` vindo do cliente.

## Integridade aplicada no D1

As migrations `0003` a `0006` implementam guardas no banco:
- sessão só pode selecionar tenant associado ao usuário;
- solicitante de ExtractionJob precisa pertencer ao tenant;
- lead relacionado ao job precisa pertencer ao mesmo tenant;
- interações e follow-ups só podem referenciar leads e usuários do mesmo tenant;
- tenant de um lead não pode ser alterado por update;
- contadores diários não podem ultrapassar os limites nem ser reduzidos;
- inserções de jobs e leads atualizam os contadores diários por triggers, com verificação antes da gravação.

As migrations permanecem versionadas. Esta migração de hospedagem não as executa e não altera o D1 remoto.

## Ciclo de ExtractionJob

`src/extraction-jobs.js` implementa operações D1 com escopo explícito por tenant:
- criação idempotente por `(tenant_id, idempotency_key)`;
- conflito quando a mesma chave é reutilizada com parâmetros diferentes;
- reivindicação apenas de jobs em estado `queued`;
- conclusão com contagem máxima de dez resultados;
- falha e repetição sem transição duplicada.

O módulo recebe `tenantId` e `requestedByUserId` de contexto confiável do servidor. Não deve ser chamado com esses campos copiados diretamente do corpo HTTP.

## Integração Pages → n8n → D1

- `POST /api/prospect` exige sessão, usa o tenant ativo da sessão e exige `Idempotency-Key`.
- O backend cria e reivindica o job no D1 e dispara o webhook n8n usando `waitUntil`.
- O webhook n8n valida `DELTA_WEBHOOK_SECRET` antes de consultar Serper.
- O fluxo existente continua gravando no Airtable.
- Ao final, o n8n agrupa os leads e chama `/api/internal/n8n/callback` com `DELTA_CALLBACK_SECRET`.
- O callback resolve o tenant pelo job persistido, normaliza telefone, faz inserção idempotente no D1 e conclui o job.
- A interface acompanha `GET /api/prospect/:jobId` e exibe os registros do D1.
- O domínio e os caminhos do webhook/callback permanecem os mesmos; o n8n não precisa ser reconfigurado para esta troca de hospedagem.

A exportação do workflow está versionada. Editar o JSON no Git não altera automaticamente a instância n8n ativa.
