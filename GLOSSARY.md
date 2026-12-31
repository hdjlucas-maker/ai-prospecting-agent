# Glossário — Delta B2B

Vocabulário compartilhado do produto. Use estes termos em specs, tickets, código, testes e documentação.

- **Assinante**: pessoa que entrou com Google e possui acesso ativo por assinatura paga ou cortesia. Seus leads são particulares.
- **Conta**: espaço privado de um assinante (equivalente ao `tenant` do D1). Nesta versão, uma conta pertence a um único assinante. Toda consulta de dado de negócio é filtrada pela conta da sessão.
- **Sessão**: vínculo autenticado entre usuário e conta ativa, mantido por cookie HttpOnly com hash de token armazenada no D1.
- **Busca**: uma execução de prospecção (`ExtractionJob`) por estado, cidade, segmento e nicho. Limite: 1 busca por dia UTC e até 10 leads por dia por conta.
- **Lead**: empresa real encontrada no Google Maps, com telefone, mensagem de IA, link de WhatsApp e etapa do funil.
- **Etapa do Funil**: estado comercial do lead: `Novo`, `Contatado`, `Em conversa`, `Qualificado`, `Fechado`, `Desqualificado`.
- **Assinatura**: direito de acesso por período. Mensal: R$ 298,97 por 30 dias. Anual: R$ 497,99 por 365 dias, até 12x. Só é ativada após confirmação de pagamento no servidor.
- **Pagamento confirmado**: evento de webhook da InfinitePay validado por assinatura e idempotência no servidor. O retorno do navegador nunca ativa acesso.
- **Cortesia**: extensão de 7 dias concedida pelo Painel Master a uma conta escolhida, somada ao fim do período vigente.
- **Painel Master**: área administrativa restrita à conta Google `hdjlucas@gmail.com`, verificada no servidor. Permite ver usuários, planos, acessos ativos/expirados, vencimento, administrar acessos e conceder cortesia.
- **Webhook n8n**: endpoint `https://n8n1.orderly.tec.br/webhook/prospect`, protegido por segredo compartilhado, responsável por consultar Serper Maps e gerar mensagens com Groq.
- **Callback de resultados**: endpoint autenticado do Worker pelo qual o n8n devolve os leads gerados. O Worker passa a ser a única fonte dos leads.
- **Cota diária**: controle atômico no D1 de 1 busca e 10 leads por conta, por dia UTC.
