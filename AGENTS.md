# Delta B2B — instruções para agentes

- Fale em português simples. Uma etapa por vez e aguarde OK antes de agir.
- Trabalhe sempre fora da `main`. `main` publica direto no site; merge e deploy só com aprovação explícita do Lucas.
- Antes de alterar o D1 remoto, verifique as tabelas existentes e apresente o plano.
- Nenhuma chave ou segredo no código versionado. Regras, chaves e validações ficam no servidor (Worker).
- Tudo no GitHub: Issues, tickets, specs e branches. Sem dependência do computador local.

## Agent skills

### Issue tracker

Issues do GitHub em `hdjlucas-maker/ai-prospecting-agent` via `gh` CLI. Veja `docs/agents/issue-tracker.md`.

### Triage labels

`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Veja `docs/agents/issue-tracker.md`.

### Domain docs

Layout single-context: `GLOSSARY.md` na raiz e ADRs em `docs/adr/`. Veja `docs/agents/domain.md`.
