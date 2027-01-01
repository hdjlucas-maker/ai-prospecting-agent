# Delta B2B — Diretrizes Obrigatórias para Agentes

Você está atuando no repositório `hdjlucas-maker/ai-prospecting-agent` (**Delta B2B**, servido em `https://orderly.tec.br`).
Fale em português simples. É **PROIBIDO** remover botões, desativar funcionalidades, criar fachadas/mocks ou alterar regras comerciais sem autorização explícita do Lucas (`hdjlucas@gmail.com`).

## 1. Única Exceção Permitida
Você só pode propor ou alterar estruturas existentes se o objetivo comprovado for:
- **Melhorar a UX/UI** (clareza visual, alinhamento, responsividade, feedback claro ao usuário, eliminação de sobreposição de elementos); ou
- **Elevar a qualidade, segurança e confiabilidade do código** (sem quebrar funcionalidades ativas nem ocultar acessos).

Antes de alterar qualquer fluxo de negócio ou remover elementos de interface, apresente o motivo e peça aprovação.

## 2. Padrões de Engenharia (Princípios de Matt Pocock)
Aplique rigorosamente em toda alteração de backend (`src/`), frontend (`site/`), migrations (`migrations/`) e testes (`tests/`):
- **Parse, Don't Validate (Zod nas fronteiras):** Nunca confie em dados externos (requisições HTTP, callbacks do n8n, webhooks de pagamento, variáveis de ambiente). Valide e normalize tudo com schemas `zod` na entrada antes de processar.
- **Estados Impossíveis Representados no Modelo:** Use estados explícitos e finitos (`queued`, `processing`, `completed`, `failed`; etapas do funil em português: `Novo`, `Contatado`, `Em conversa`, `Qualificado`, `Fechado`, `Desqualificado`).
- **TDD & Testes Pela Fronteira Real (`node --test`):** Todo bug corrigido ou regra nova exige teste automatizado pela fronteira HTTP/SQLite (`npm test`). O adaptador local (`tests/helpers/d1.js`) deve espelhar fielmente o comportamento real da API do Cloudflare D1 (ex.: `env.DB.prepare().bind()` em `batch()`, múltiplos headers `Set-Cookie` separados via `Headers.append`).
- **Código Enxuto e Deep Modules:** Prefira funções pequenas, diretas e coesas em JavaScript/ES Modules puro, sem frameworks pesados no frontend (`site/`).
- **Contratos Explícitos:** Mantenha nomes de campos consistentes entre Worker, D1 e workflow do n8n (`jobId`, `businessName`, `phone`, `phoneE164`, `pitch`, `whatsappUrl`).

## 3. Regras de Negócio Imutáveis (Issue #25)
- **Contabilização por Ciclo (Sem Trava Diária):** Franquias são medidas pelo período da assinatura (`current_period_start` até `current_period_end`), nunca por dia.
- **Plano Mensal (`R$ 298,97` / 30 dias):** Libera todas as ferramentas (Busca Maps, IA Groq, WhatsApp e CRM) com franquia total de **60 buscas / 600 leads** no ciclo (30% da capacidade mensal equivalente).
- **Plano Anual (`R$ 497,99` / 365 dias — até 12x):** Libera todas as ferramentas com franquia total de **2.400 buscas / 24.000 leads** no ciclo (equivalente a 2.000 leads/mês).
- **Upgrade Imediato com 10% OFF (`upgrade_annual`):** Quando um assinante Mensal atinge os 600 leads no ciclo, o sistema oferece upgrade imediato para o Plano Anual por **R$ 448,19 (10% de desconto)**, liberando os 24.000 leads por 365 dias após confirmação do pagamento.
- **Conta Master (`hdjlucas@gmail.com`):** Acesso exclusivo ao `/master` validado no servidor (`isMaster`), com ativação Mensal/Anual, cortesia de 7 dias e cota ilimitada (`100.000 buscas / 1.000.000 leads`).

## 4. Arquitetura, Segurança e Deploy
- **Stack Oficial:** Cloudflare Worker (`src/index.js`) + Static Assets (`site/`) + Cloudflare D1 (`delta-db`) + n8n (`https://orderly.tec.br`) + InfinitePay. **Zero Airtable.**
- **Login Exclusivo com Google:** Manter sempre ativo o botão **Continuar com Google ↗** em `site/acesso.html` apontando para `/api/auth/google/start`, com sessão em cookie `HttpOnly; Secure; SameSite=Lax` e hash SHA-256 no D1.
- **Isolamento Multi-Tenant:** `tenant_id` e `isMaster` vêm exclusivamente da sessão no servidor, nunca do navegador.
- **Proteção XSS & CSRF:** Nunca usar `innerHTML` com dados externos (usar `textContent` e DOM API). Validar `Origin` em mutações e sanitizar URLs `wa.me`.
- **Segredos Fora do Código:** Nunca commitar chaves reais; usar Secrets do Wrangler e variáveis de ambiente do n8n (`N8N_WEBHOOK_SECRET`, `N8N_CALLBACK_SECRET`).
- **Deploy Automático:** Todo `git push origin main` dispara o build na Cloudflare; antes de qualquer push, rodar `npm test` e garantir 100% de aprovação.

## Agent skills

### Issue tracker
Issues do GitHub em `hdjlucas-maker/ai-prospecting-agent` via `gh` CLI (ver Issue #16 e Issue #25). Veja `docs/agents/issue-tracker.md`.

### Triage labels
`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Veja `docs/agents/issue-tracker.md`.

### Domain docs
Layout single-context: `GLOSSARY.md` na raiz e ADRs em `docs/adr/`. Veja `docs/agents/domain.md`.
