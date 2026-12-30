# Auditoria técnica — Issue #13

**Base auditada:** `main`, commit de fundação `47ef972c3771e860a4b04234d963c497184f9e85`, antes das alterações de configuração registradas em dezembro de 2026.

## Stack e arquivos confirmados

- Cloudflare Worker: `src/index.js`.
- Assets estáticos: `site/`, servidos pelo binding `ASSETS`.
- Cloudflare D1: banco `delta-db`; schema em `migrations/0001_initial_schema.sql`.
- Health check: `functions/api/health.js`.
- Prospecção: `site/app.js` chama o webhook n8n.
- Workflow versionado: `n8n/workflows/prospeccao-delta.json`.
- CI: `.github/workflows/cloudflare-pages.yml`.
- Configuração Wrangler: `wrangler.toml`.
- Documentação inicial: `README.md`.

Não foi identificado `package.json` nem configuração de framework de frontend nos arquivos consultados. A listagem integral da árvore do repositório não ficou disponível nesta auditoria; portanto, esta relação é dos caminhos efetivamente inspecionados, não uma afirmação de inventário exaustivo.

## Fluxo existente

`site/app.js` envia estado, cidade, segmento e nicho diretamente para `https://n8n1.orderly.tec.br/webhook/prospect`.

O workflow exportado executa:
1. Recebe a solicitação pelo Webhook.
2. Consulta Google Maps via Serper.
3. Filtra resultados com telefone e limita a lista a 10 itens.
4. Gera mensagem com Groq.
5. Registra os resultados no Airtable.

A exportação contém placeholders para credenciais Serper e Groq; os valores reais devem permanecer nas credenciais do n8n. O Airtable é o CRM operacional do fluxo existente.

## Estado funcional verificado no código

| Área | Estado observado |
|---|---|
| Worker e assets | Implementados |
| Health check | Implementado; consulta D1 quando binding existe |
| Schema D1 | Estrutura inicial criada |
| Binding D1 em Wrangler | Adicionado à main nesta etapa |
| Autenticação na main | Ainda não implementada na base auditada |
| Isolamento multi-tenant nas rotas | Ausente na base auditada |
| CRM D1 | Tabelas previstas, sem rotas integradas |
| Prospecção | Operacional pelo fluxo n8n/Airtable versionado |
| Limite diário por organização | Não implementado; o nó Limit restringe cada execução a 10 resultados |
| Testes automatizados | CI original executava apenas verificações sintáticas |

## Segurança e configuração

A chamada direta do navegador ao webhook não possui sessão de usuário nem associação autenticada a uma organização. Nenhuma rota de leads no Worker foi encontrada na base auditada. O binding D1 foi incluído em `wrangler.toml`; isso configura o Worker, mas não comprova por si só o estado do ambiente remoto.

Não foram executadas chamadas externas, consultas pagas a Serper/Groq, migrations remotas ou deploy durante a inspeção.

## Sequência técnica

1. **Issue #13:** auditoria registrada e aprovada pelo responsável para iniciar implementação.
2. **Issue #12:** isolamento relacional no D1, idempotência, limite diário, processamento assíncrono compatível com o n8n e testes críticos.
3. **Issue #1:** autenticação, recuperação de senha, seleção e persistência de tenant ativo, proteção de rotas privadas.
4. Issues verticais seguintes: consumir o contexto autenticado e os serviços compartilhados sem aceitar `tenant_id` arbitrário do cliente.

## Limites desta auditoria

Não foi possível confirmar por ferramenta conectada o estado atual do Cloudflare, a aplicação remota das migrations ou a execução real do workflow n8n. Esses pontos permanecem como validações de ambiente, não como fatos inferidos do código.
