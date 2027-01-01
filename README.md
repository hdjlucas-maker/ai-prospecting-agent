# Delta B2B — Orderly Prospecção

Plataforma B2B de prospecção inteligente servida em `https://orderly.tec.br` sobre **Cloudflare Workers + Static Assets + Cloudflare D1**, com login exclusivo via **Google OAuth**, automação de busca/IA via **n8n (Serper Maps + Groq)**, checkout via **InfinitePay** e **CRM próprio**.

## Arquitetura Oficial
- **Worker & API (`src/`):** Roteamento, autenticação Google OAuth (`src/auth.js`), cobrança e webhooks (`src/billing.js`), disparo de buscas (`src/prospect.js`, `src/extraction-jobs.js`), callback autenticado do n8n (`src/callback.js`), CRM (`src/crm.js`) e Painel Master (`src/master.js`).
- **Frontend PWA (`site/`):** HTML/CSS/JS puro sem frameworks (`index.html`, `acesso.html`, `crm.html`, `planos.html`, `master.html`, `manifest.webmanifest`, `sw.js`).
- **Banco de Dados (`migrations/`):** Cloudflare D1 (`delta-db`), migrations `0001` a `0008` com isolamento multi-tenant e cotas por ciclo.
- **Automação (`n8n/workflows/prospeccao-delta.json`):** Workflow n8n que valida `X-Delta-Webhook-Secret`, busca no Serper Maps, gera mensagens via Groq e devolve os leads em `POST /api/internal/n8n/callback`.

## Regras Comerciais (Issue #25)
- **Plano Mensal (`R$ 298,97` / 30 dias):** 60 buscas / 600 leads no ciclo, sem limite diário.
- **Plano Anual (`R$ 497,99` / 365 dias — até 12x):** 2.400 buscas / 24.000 leads no ciclo, sem limite diário.
- **Upgrade 10% OFF:** Assinantes Mensais que atingem 600 leads no ciclo podem migrar imediatamente para o Anual por `R$ 448,19`.
- **Conta Master (`hdjlucas@gmail.com`):** Acesso exclusivo a `/master` e cota ilimitada.

## Testes e Deploy
```bash
npm test
```
Todo `git push origin main` (após aprovação de todos os testes) dispara o deploy automático no Cloudflare Worker `delta-orderly`.
