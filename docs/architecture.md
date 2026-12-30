# Arquitetura — Delta B2B

## Stack

- Cloudflare Pages hospeda o conteúdo estático de `site/` e executa as funções em `functions/`.
- Cloudflare Pages Functions encaminha as rotas de API ao roteador de aplicação existente em `src/index.js`.
- Cloudflare D1 permanece como banco principal do produto, com binding `DB` apontando para o banco existente `delta-db`.
- n8n continua executando o workflow de prospecção.
- Serper Maps é a fonte de estabelecimentos; Groq gera mensagens; Airtable continua recebendo os registros pelo workflow existente.

A migração de Worker + Static Assets para Pages + Functions altera a camada de hospedagem/entrada HTTP. Não altera os contratos das rotas, o schema D1, os dados ou o workflow n8n.

## Roteamento Pages

- `functions/api/health.js` atende diretamente `GET /api/health` e verifica o binding D1.
- `functions/api/[[path]].js` é a rota catch-all para as demais requisições sob `/api/*`.
- O catch-all encaminha a requisição, o ambiente e o mecanismo `waitUntil` ao roteador em `src/index.js`.
- `src/index.js` continua sendo a fonte de verdade para autenticação, prospecção, consulta de jobs e callback interno.
- Os arquivos estáticos permanecem em `site/`; o roteador legado não deve ser usado para servir assets na arquitetura Pages.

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
- A Pages Function encaminha a solicitação ao backend, que envia identificador do job e parâmetros da busca ao n8n. O navegador não define o tenant.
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
- Rotas Pages: validar o encaminhamento ao roteador existente e respostas de erro sem depender de Static Assets.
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
- O backend cria e reivindica o job no D1 e dispara o webhook n8n sem bloquear a resposta HTTP, usando `waitUntil`.
- O webhook n8n valida `DELTA_WEBHOOK_SECRET` antes de consultar Serper.
- O fluxo existente continua gravando no Airtable.
- Ao final, o n8n agrupa os leads e chama `/api/internal/n8n/callback` com `DELTA_CALLBACK_SECRET`.
- O callback resolve o tenant pelo job persistido, normaliza telefone, faz inserção idempotente no D1 e conclui o job.
- A interface acompanha `GET /api/prospect/:jobId` e exibe os registros do D1.
- O domínio e os caminhos do webhook/callback permanecem os mesmos; o n8n não precisa ser reconfigurado para esta mudança de hospedagem.

A exportação do workflow está versionada. Editar o JSON no Git não altera automaticamente a instância n8n ativa.
