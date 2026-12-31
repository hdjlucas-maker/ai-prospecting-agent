# Delta B2B — Orderly

Aplicação de prospecção B2B servida pelo Cloudflare Worker `delta-orderly` em `delta.orderly.tec.br`, com banco D1 `delta-db`, login Google, assinaturas confirmadas no servidor e CRM próprio.

## Arquitetura

- **Worker + Static Assets:** `src/index.js` e `site/`, configurados em `wrangler.toml`. Regras, chaves e validações ficam no servidor.
- **D1 (`delta-db`):** schema e guardas versionados em `migrations/` (0001 a 0007). Sem Airtable.
- **n8n:** `https://n8n1.orderly.tec.br/webhook/prospect` consulta Serper Maps e gera mensagens com Groq, protegido por segredo, e devolve os leads ao callback autenticado do Worker.
- **Especificação e tickets:** Issue #16 e Issues #17–#24 no GitHub.

## Desenvolvimento e validação

Com Node.js 22:

```bash
npm run check
npm test
```

Os testes usam SQLite local compatível com D1 e não tocam no banco remoto.

## Segurança e operação

- Nenhuma chave no código: valores reais ficam em secrets do Worker e credenciais do n8n. `GLOSSARY.md` define o vocabulário do produto.
- Antes de aplicar migrations ou publicar no domínio, conferir o estado remoto e obter aprovação explícita.
- Não há deploy automático em `main`; merge e publicação são manuais e aprovados pelo Lucas.
