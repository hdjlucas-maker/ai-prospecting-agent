# Glossário — Delta B2B

Vocabulário compartilhado do produto. Use estes termos em specs, tickets, código, testes e documentação.

- **Assinante**: pessoa que entrou com Google e possui acesso ativo por assinatura paga ou cortesia. Seus leads são particulares.
- **Conta**: espaço privado de um assinante (equivalente ao `tenant` do D1). Uma conta pertence a um único assinante. Toda consulta de dado de negócio é filtrada pela conta da sessão.
- **Sessão**: vínculo autenticado entre usuário e conta ativa, mantido por cookie `HttpOnly; Secure; SameSite=Lax` (`delta_session`) com hash SHA-256 armazenado no D1.
- **Busca**: uma execução de prospecção (`ExtractionJob`) por estado, cidade, segmento e nicho, retornando até 10 leads por execução.
- **Lead**: empresa real encontrada no Google Maps, com telefone normalizado E.164, mensagem de IA, link seguro de WhatsApp e etapa do funil.
- **Etapa do Funil**: estado comercial do lead: `Novo`, `Contatado`, `Em conversa`, `Qualificado`, `Fechado`, `Desqualificado`.
- **Assinatura**: direito de acesso por período, ativado somente após confirmação de pagamento via webhook no servidor:
  - **Mensal**: `R$ 298,97` por 30 dias — franquia total de **60 buscas / 600 leads** no ciclo (30% da capacidade mensal equivalente).
  - **Anual**: `R$ 497,99` por 365 dias (até 12x) — franquia total de **2.400 buscas / 24.000 leads** no ciclo (equivale a 2.000 leads/mês).
  - **Upgrade Anual (`upgrade_annual`)**: desconto imediato de **10% (`R$ 448,19`)** liberado quando um assinante Mensal atinge os 600 leads no ciclo.
- **Pagamento confirmado**: evento de webhook da InfinitePay validado por assinatura e idempotência no servidor. O retorno do navegador nunca ativa acesso.
- **Cortesia**: extensão de 7 dias concedida pelo Painel Master a uma conta escolhida, somada ao fim do período vigente (franquia de 15 buscas / 150 leads no período).
- **Painel Master**: área administrativa (`/master`) restrita à conta Google `hdjlucas@gmail.com`, verificada no servidor (`isMaster`). Permite listar usuários, ativar plano Mensal ou Anual (365d), conceder cortesia de 7 dias e revogar acessos com auditoria.
- **Webhook n8n**: endpoint `https://orderly.tec.br`, protegido por `X-Delta-Webhook-Secret`, responsável por consultar Serper Maps e gerar mensagens com Groq.
- **Callback de resultados**: endpoint autenticado `POST /api/internal/n8n/callback` (protegido por `X-Delta-Callback-Secret`) pelo qual o n8n devolve os leads gerados ao Worker.
- **Cota por Ciclo**: controle atômico no D1 (`migrations/0008_cycle_quotas_and_upgrade.sql`) que contabiliza buscas e leads dentro do ciclo vigente da assinatura, sem trava diária.
