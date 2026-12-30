# Arquitetura — Delta B2B

## Stack preservada

- Cloudflare Worker e Static Assets.
- Cloudflare D1 como banco principal do produto.
- n8n como executor do fluxo existente de prospecção.
- Serper Maps como fonte de estabelecimentos.
- Groq para geração de mensagens.
- Airtable permanece no fluxo operacional atual até a integração gradual do CRM D1.

Não há migração de stack nem substituição abrupta do fluxo ativo.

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
- O n8n continua executando Serper e Groq. A integração deve transportar o identificador do job e o contexto de tenant criado pelo Worker; o navegador não define o tenant.
- O callback do n8n deverá ser autenticado por segredo de serviço e validar o job no D1 antes de persistir resultados.

## Limite inicial

O limite é por organização e por dia UTC:
- no máximo 1 solicitação de prospecção por dia;
- no máximo 10 leads persistidos por dia.

A reserva de cota deve ser atômica no D1. Não usar uma consulta seguida de escrita sem transação/condição, pois duas requisições simultâneas poderiam ultrapassar o limite.

## Segredos

Credenciais Serper, Groq, Airtable, chaves de sessão e tokens ficam em credenciais do n8n ou secrets/variáveis protegidas do ambiente. Nunca versionar valores reais. Arquivos de exemplo sem segredos reais permanecem no Git.

## Testes

- Unitários: normalização de telefone brasileiro e construção de URL WhatsApp.
- Integração D1/SQLite compatível: relações entre tenants, sessões, jobs, leads, interações, follow-ups e cotas.
- Pipeline: repetir a mesma chave de idempotência não duplica o job.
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

As migrations estão versionadas e ainda não foram aplicadas ao D1 remoto. A aplicação será feita na etapa de implantação controlada, após validação do estado real do banco.


## Ciclo de ExtractionJob

`src/extraction-jobs.js` implementa operações D1 com escopo explícito por tenant:
- criação idempotente por `(tenant_id, idempotency_key)`;
- conflito quando a mesma chave é reutilizada com parâmetros diferentes;
- reivindicação apenas de jobs em estado `queued`;
- conclusão com contagem máxima de dez resultados;
- falha e repetição sem transição duplicada.

O módulo recebe `tenantId` e `requestedByUserId` de contexto confiável do servidor. Não deve ser chamado com esses campos copiados diretamente do corpo HTTP.

A chamada do Worker para o webhook n8n e o callback autenticado de resultados ainda dependem da rota autenticada e da configuração de segredo de serviço. O frontend atual continua no fluxo legado até essa integração ser concluída; não houve alteração no workflow ativo do n8n.


## Integração funcional versionada

- `POST /api/prospect` exige sessão, usa o tenant ativo da sessão e exige `Idempotency-Key`.
- O Worker cria e reivindica o job no D1 e dispara o webhook n8n sem bloquear a resposta HTTP.
- O webhook n8n valida `DELTA_WEBHOOK_SECRET` antes de consultar Serper.
- O fluxo existente continua gravando no Airtable.
- Ao final, o n8n agrupa os leads e chama `/api/internal/n8n/callback` com `DELTA_CALLBACK_SECRET`.
- O callback resolve o tenant pelo job persistido, normaliza telefone, faz inserção idempotente no D1 e conclui o job.
- A interface acompanha `GET /api/prospect/:jobId` e exibe os registros do D1.
- Se a validação do segredo do webhook falhar, o n8n reporta a falha ao callback para não deixar o job indefinidamente em processamento.

A exportação do workflow está versionada. Ela precisa ser atualizada na instância n8n e receber as variáveis de ambiente descritas em `docs/operations.md`; editar o JSON no Git não altera automaticamente a instância ativa.
