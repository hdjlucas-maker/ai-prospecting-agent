# Especificação — Delta B2B v2 (Worker + D1, sem Airtable)

## Problem Statement

Hoje o Delta B2B é um formulário público que chama o webhook do n8n diretamente do navegador, sem login, sem cobrança e sem CRM próprio: os leads ficam no Airtable de uma única conta e qualquer pessoa pode disparar buscas. Quem quer vender a solução não consegue oferecer acesso privado por assinante, controlar uso diário, cobrar antes de liberar ou acompanhar o funil dentro do produto. Além disso, há configuração espalhada (Pages, workflow de deploy automático, migrations parciais no D1) que pode confundir e derrubar o que já funciona.

## Solution

Transformar o Delta B2B em uma aplicação servida pelo Worker `delta-orderly` no domínio `delta.orderly.tec.br`, com dados no D1 `delta-db`, login somente com Google, cobrança pela InfinitePay confirmada no servidor, CRM próprio (Kanban e tabela) com leads privados por conta, limite de 1 busca e 10 leads por dia, e Painel Master restrito ao administrador. O n8n continua consultando Serper Maps e Groq, mas passa a devolver os resultados por callback autenticado ao Worker, que se torna a única fonte dos leads. Sem teste grátis, sem Airtable, sem chaves no front.

## User Stories

1. Como visitante, quero ver uma abertura digital e futurista com tema espacial, para entender o produto antes de entrar.
2. Como visitante, quero ver as páginas Planos e checkout, FAQ com e-mail de suporte, Como usar e Vídeos, para tirar dúvidas e decidir antes de assinar.
3. Como visitante, quero que o site funcione bem no celular, Windows, Linux e Android e possa ser instalado como PWA, para usar como aplicativo.
4. Como visitante, quero ver um favicon próprio, para reconhecer a marca na aba e na tela inicial.
5. Como visitante sem assinatura, quero entrar somente com minha conta Google, para não precisar criar nem lembrar senha.
6. Como assinante, quero que meus dados fiquem vinculados à minha conta Google, para que ninguém mais veja meus leads.
7. Como visitante sem pagamento confirmado, quero ser impedido de disparar buscas e ver o plano de assinatura, para que o acesso só seja liberado após a confirmação do pagamento no servidor.
8. Como assinante, quero escolher o plano mensal de R$ 298,97 por 30 dias ou o anual de R$ 497,99 por 365 dias em até 12x, para pagar da forma que preferir.
9. Como assinante, quero pagar com PIX ou cartão pelo checkout da InfinitePay, sem ver a marca da InfinitePay anunciada no site, para ter uma experiência coerente com a marca Delta.
10. Como assinante, quero que meu acesso seja ativado automaticamente quando o pagamento for confirmado pelo servidor, sem precisar enviar comprovante ou confiar no retorno do navegador.
11. Como assinante, quero que eventos de pagamento repetidos não ativem nem estendam minha assinatura duas vezes, para manter o histórico correto.
12. Como assinante, quero fazer 1 busca por dia informando estado, cidade, segmento e nicho, para encontrar empresas reais do Google Maps.
13. Como assinante, quero receber até 10 leads por busca e por dia, com nome, telefone, endereço/site, mensagem de IA e botão do WhatsApp, para iniciar abordagens rapidamente.
14. Como assinante, quero que o botão do WhatsApp abra a mensagem pronta com o telefone normalizado e codificado, para não perder tempo copiando texto.
15. Como assinante, quero ver quanto de cota diária ainda tenho e ser avisado quando já usei a busca do dia, para não ser surpreendido.
16. Como assinante, quero tentar novamente uma busca que falhou sem consumir uma segunda cota nem duplicar leads, para não perder o direito do dia por falha técnica.
17. Como assinante, quero visualizar meus leads em Kanban e em tabela, para acompanhar o funil e consultar detalhes.
18. Como assinante, quero mover leads entre as etapas Novo, Contatado, Em conversa, Qualificado, Fechado e Desqualificado, para refletir o andamento comercial.
19. Como assinante, quero registrar notas e valor estimado em cada lead, para organizar o acompanhamento e priorizar oportunidades.
20. Como assinante com assinatura expirada, quero continuar vendo os leads já gerados, mas sem poder fazer nova busca, para não perder meu histórico.
21. Como Lucas (administrador), quero acessar o Painel Master somente com a conta `hdjlucas@gmail.com`, para que nenhum outro usuário administre a plataforma.
22. Como Lucas, quero ver usuários cadastrados, plano, acessos ativos e expirados e vencimento de cada conta, para acompanhar a base.
23. Como Lucas, quero administrar os acessos (ativar, ajustar plano/período ou revogar), para resolver casos individualmente sem mexer no banco na mão.
24. Como Lucas, quero conceder cortesia de 7 dias a uma conta escolhida, mesmo que esteja expirada, somando ao vencimento atual, para atender acordos comerciais.
25. Como Lucas, quero que a cortesia não substitua nem esconda pagamentos reais, para manter a distinção entre acesso pago e cortesia.
26. Como usuário, quero que minhas ações de login e busca sejam limitadas contra abuso, para proteger a conta e evitar estouro de custos.
27. Como usuário, quero que todo texto exibido (nome de empresa, notas, mensagens) seja tratado contra XSS, para não sofrer injeção de script.
28. Como usuário, quero que o webhook do n8n e o callback de resultados exijam segredo validado no servidor, para impedir buscas e inserção forjada de leads.
29. Como mantenedor, quero todas as regras, chaves e validações no servidor com Zod e nada no front, para manter um único ponto de confiança.
30. Como mantenedor, quero o Worker como única fonte dos leads, sem Airtable, para eliminar divergência de dados e dependência externa.
31. Como mantenedor, quero o deploy apenas por ação manual aprovada, fora da `main`, com o Pages e o workflow antigo removidos, para não quebrar o que já funciona nem recriar configuração confusa.
32. Como mantenedor, quero usar apenas recursos dentro dos planos grátis e sem gasto antes do primeiro cliente, para manter o custo zero nesta fase.

## Implementation Decisions

- **Hospedagem:** Worker `delta-orderly` com Static Assets (`site/`) e binding D1 `DB` (`delta-db`, id `345e8fc1-c1e7-42e4-b066-825257a25b71`). Domínio `delta.orderly.tec.br` preservado. Remover o workflow de deploy no Pages; não existe projeto Pages `delta-orderly` na conta para excluir.
- **D1 existente:** o banco remoto já contém as 16 tabelas da migration 0001 e `auth_rate_limits` (0002), mas **nenhum trigger** das migrations 0003–0006. Antes de alterar: conferir histórico e aplicar apenas migrations aditivas, sem dropar tabelas nem apagar dados.
- **Migrations aditivas necessárias:** aplicar as guardas de integridade e cota (0003–0006, idempotentes via `IF NOT EXISTS`) e uma migration nova para: (a) alinhar `leads.pipeline_stage` às 6 etapas em português (`Novo`, `Contatado`, `Em conversa`, `Qualificado`, `Fechado`, `Desqualificado`), (b) coluna de notas do lead, (c) registro de cortesia e concessão por usuário/tenant, (d) campos de controle da assinatura/cortesia quando necessários. Toda alteração de coluna com CHECK em SQLite será feita por reconstrução segura de tabela com preservação de linhas, ou por coluna adicional quando possível.
- **Isolamento:** uma conta (`tenant`) por assinante, criada no primeiro login Google. `tenant_id` e papel de administrador nunca vêm do navegador: são resolvidos no servidor a partir da sessão. Toda consulta de lead, job, interação ou assinatura inclui o `tenant_id` da sessão. Triggers do D1 reforçam as relações entre entidades.
- **Autenticação:** fluxo OAuth Google no servidor (authorization code + state + PKCE quando suportado), troca de código com `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` em secrets do Worker, criação de usuário por `google_sub`/email, sessão em cookie `HttpOnly`, `Secure`, `SameSite=Lax`, com hash de token no D1 e expiração. Sem senha, sem token de sessão em localStorage.
- **Painel Master:** verificação no servidor de que o `google_sub`/email da sessão corresponde à conta Google `hdjlucas@gmail.com` (configurável por secret `MASTER_EMAIL`), além de checagem de sessão ativa; rotas `/api/master/*` bloqueiam qualquer outro usuário antes de tocar no D1.
- **Validação:** Zod no servidor para todos os corpos de requisição, parâmetros de busca, etapas do funil, valores monetários, payloads de webhook e configuração de ambiente. Nenhuma regra de autorização ou preço confiada no front.
- **Preços e planos:** constantes de servidor — mensal R$ 298,97 / 30 dias; anual R$ 497,99 / 365 dias, até 12x. Sem teste grátis. `subscriptions.status` só passa a `active` via webhook confirmado da InfinitePay.
- **Checkout InfinitePay:** o Worker cria a cobrança pela API da InfinitePay com referência única que liga o pagamento à conta do assinante. O webhook da InfinitePay valida assinatura, usa `payment_events` para idempotência por `provider_event_id` e ativa/extende `current_period_end`. O nome da InfinitePay não é anunciado no site.
- **Busca e cota:** `POST /api/prospect` exige sessão, assinatura ativa ou cortesia vigente e `Idempotency-Key`. Cria `ExtractionJob` com chave única por conta, reserva cota de 1 busca/dia UTC atomicamente no D1 e envia `jobId` + parâmetros ao webhook n8n com `X-Delta-Webhook-Secret`. O n8n valida o segredo antes de consultar Serper e Groq e remove a gravação no Airtable. Ao final, chama `POST /api/internal/n8n/callback` com `X-Delta-Callback-Secret`, enviando os leads do `jobId`; o Worker valida o job no D1, normaliza telefone, limita a 10 leads e grava com idempotência por `(tenant_id, phone_e164)`. `GET /api/prospect/:jobId` acompanha o estado e devolve os leads da conta da sessão.
- **CRM:** rotas tenant-scoped para listar leads (Kanban e tabela), atualizar etapa, notas e valor estimado, com validação Zod da transição e dos valores. Etapas: `Novo`, `Contatado`, `Em conversa`, `Qualificado`, `Fechado`, `Desqualificado`.
- **Segurança adicional:** CSRF por `SameSite=Lax` + verificação de origem em requisições de mutação; rate limit por IP/conta em login e busca (`auth_rate_limits` e controle no Worker); escape de texto no front (nunca `innerHTML` com dado externo); URLs de WhatsApp construídas apenas a partir de dígitos validados e `encodeURIComponent`; nenhuma chave no código versionado (`.dev.vars.example` só com nomes); cache `no-store` em rotas privadas.
- **Frontend e visual:** JavaScript sem framework, com tema digital/futurista e abertura espacial, favicon, responsivo, manifest PWA + service worker instalável em Windows, Linux e Android. Páginas: Planos e checkout, CRM (Kanban + tabela), FAQ com `delta@orderly.tec.br`, Como usar e Vídeos (espaços reservados editáveis, sem hospedagem paga).
- **GitHub:** trabalho em branch fora da `main`, Issues e tickets como fonte de verdade, sem deploy automático; merge e publicação somente após aprovação explícita do Lucas.

## Testing Decisions

**Seams propostos (confirmar antes de escrever testes):**

1. **Fronteira HTTP do Worker + D1 local**: cada teste faz uma requisição HTTP ao roteador do Worker com D1 local (SQLite), cobrindo comportamento de ponta a ponta: login Google (mock do provider OAuth), sessão, ativação por webhook de pagamento, bloqueio sem pagamento, cota diária, busca idempotente, callback do n8n, isolamento entre contas, CRM, expiração/cortesia e bloqueio do Painel Master. O que não cobre: OAuth real com o Google, cobrança real na InfinitePay, renderização visual.
2. **Contrato do workflow n8n**: validação da exportação versionada e do payload de entrada/saída (presença do segredo, limites, campos de leads e remoção do nó Airtable) contra um contrato fixo. O que não cobre: execução real no TV box e chamadas pagas a Serper/Groq.

**Boa teste**: verifica comportamento externo pela fronteira HTTP ou pelo contrato do workflow, com asserções sobre respostas e estado persistido, nunca sobre funções internas nem detalhes de implementação.

**Prioridade (red → green, um slice por vez):** (1) sessão e isolamento por conta, (2) pagamento confirmado libera acesso / sem pagamento bloqueia, (3) cota de 1 busca e 10 leads + idempotência, (4) callback autenticado e CRM tenant-scoped, (5) Painel Master bloqueado no servidor e cortesia.

**Prior art:** testes de integração D1/SQLite e de rotas existentes na branch `origin/backup-antes-limpeza` (`tests/*.test.js`, usando `node --test`).

## Out of Scope

- Teste grátis, login por senha, recuperação de senha e verificação de e-mail por senha.
- Airtable como CRM ou sincronização com Airtable.
- Exibição da marca InfinitePay no site, anúncio de parcelamento fora do checkout.
- Conteúdo de vídeos e hospedagem de mídia (apenas espaços reservados).
- Múltiplos usuários por conta ou permissões por papel além de assinante/master.
- Envio de e-mails transacionais (o FAQ usa `delta@orderly.tec.br`).
- Mudança de DNS, exclusão de Worker ou deploy em produção sem aprovação.
- Gasto pago antes do primeiro cliente (Serper/Groq/InfinitePay apenas com chaves já existentes e uso sob demanda).

## Further Notes

- Estado real conferido em 31/12/2026: Worker `delta-orderly` no ar servindo estáticos sem bindings/secrets; nenhum projeto Pages `delta-orderly`; D1 `delta-db` com tabelas de 0001/0002 e 0 triggers; `gh` e Wrangler autenticados como `hdjlucas@gmail.com`.
- As Issues antigas #1–#12 descrevem o plano anterior (senha, Airtable, multiusuário por tenant) e devem ser consideradas histórico, não spec desta versão.
- A aplicação das migrations e a configuração dos secrets são etapas manuais com aprovação específica; este spec não autoriza execução em produção.
