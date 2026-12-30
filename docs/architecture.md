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
