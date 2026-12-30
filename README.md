# Delta

Interface web para iniciar prospeccao pelo workflow n8n existente e acompanhar o CRM no Airtable.

## Publicacao no Cloudflare Pages

O GitHub Actions publica `site/` no projeto Cloudflare Pages `delta-orderly` a cada push em `main`.
Configure os secrets `CLOUDFLARE_API_TOKEN` (permissao Cloudflare Pages: Edit) e `CLOUDFLARE_ACCOUNT_ID` nas configuracoes do repositorio.
Depois do primeiro deploy, associe `delta.orderly.tec.br` ao projeto Pages no painel Cloudflare.

## Workflow n8n

O workflow exportado esta em `n8n/workflows/prospeccao-delta.json`.
Os valores das credenciais Serper e Groq foram removidos da copia versionada; configure-os como credenciais no n8n antes de importar ou reutilizar essa exportacao.
O workflow ativo informado continua usando o Airtable como CRM.
