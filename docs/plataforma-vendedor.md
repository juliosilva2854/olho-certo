# Painel master — plataforma do desenvolvedor/vendedor

Visão do dono do SaaS sobre o Olho Certo, entregue sobre o admin
básico da fase 5 (migration `0010_platform_billing.sql`).

**É uma plataforma separada do sistema do cliente** (`apps/admin`,
porta **5174** em dev), não uma aba dentro dele: login próprio,
sessão própria e bundle próprio — o app do cliente (`apps/web`,
5173) não contém código, menu nem chamadas `/admin/*` do painel.
Acesso só para `users.platform_role = 'admin'` (bootstrap por
`PLATFORM_ADMIN_EMAILS` no `.env` da API, promovido só via login
Google com e-mail verificado — ver docs/login-google.md); conta que não é admin é
recusada já no login do painel, sem ver tela nenhuma, e qualquer
outro usuário autenticado — inclusive dono de estabelecimento —
recebe **404** em todas as rotas `/admin/*` da API.

Local: o `iniciar-olho-certo.bat` sobe os três (API 3333, cliente
5173, master 5174) em segundo plano e mostra os endereços em
`localhost` e no IP da rede. Manual: `cd apps/admin && npm ci
&& npm run dev`.

**Hospedagem depois (subdomínios):** publique cada front no seu
endereço — ex. `app.olhocerto.com.br` (cliente, `apps/web`),
`admin.olhocerto.com.br` (master, `apps/admin`) e
`api.olhocerto.com.br` (API) — com `VITE_API_URL` apontando p/ a
API nos dois fronts, `CORS_ORIGINS` da API listando os dois domínios
e `PUBLIC_BASE_URL=https://app.olhocerto.com.br` p/ os links
gerados. O master pode ainda ficar atrás de VPN/IP allowlist: ele
não precisa ser público para o cliente funcionar.

> **Cobrança simulada (sandbox).** Nenhum gateway real está
> conectado: faturas, Pix/boleto/cartão e webhook são fictícios e
> marcados como simulados na UI e nas respostas (`simulated: true`,
> selo "cobrança simulada"). Nenhum e-mail é enviado (não existe
> provedor de e-mail real); avisos da régua ficam registrados na
> auditoria da plataforma e visíveis no painel.

## Como operar o painel

Quatro abas:

- **Visão geral** — MRR (soma do preço mensal das assinaturas ativas
  + inadimplentes em graça), receita do mês (faturas pagas no mês,
  fuso America/Sao_Paulo), estabelecimentos, assinaturas por status,
  inadimplência (valor vencido + em aberto), churn de 30 dias
  (canceladas ÷ base pagante + canceladas), gráfico de crescimento
  (novos/total por mês, 12 meses), trials acabando em 7 dias e lista
  de inadimplentes/suspensos com atalho p/ a ficha. Botão
  **Rodar régua de cobrança** executa a varredura na hora.
- **Clientes** — busca por nome, filtro por acesso (ativo/suspenso),
  plano e status da assinatura. A **ficha do cliente** traz: dono,
  cliente desde, última atividade, vendas do tenant (30d e total),
  assinatura (status, trial, próxima cobrança, graça), **uso x
  limites** (mesas/usuários/câmeras/estabelecimentos do dono),
  recursos do plano, equipe, faturas e notas internas. Ações:
  - **Trocar plano** (+ método de pagamento): assina o plano na hora
    (pago → `ativa`, trial → `trial`); não gera fatura nem reativa
    tenant suspenso sozinho.
  - **Estender trial (+14 dias)**: soma ao fim do trial (ou a hoje,
    se já venceu), volta p/ `trial` e reativa o acesso.
  - **Gerar cobrança manual**: fatura simulada do preço do plano
    (ou valor informado via API), vencendo em 3 dias, com instruções
    fictícias do método escolhido.
  - **Marcar fatura como paga** (baixa manual; reativa se suspenso)
    ou **cancelar fatura**.
  - **Cancelar assinatura**: acesso até o fim do período atual; a
    régua suspende depois. Conta no churn.
  - **Suspender/reativar estabelecimento**: trava de acesso imediata
    (`tenants.status`), espelhada no status da assinatura.
  - **Notas internas**: só a plataforma vê; nunca vão p/ o tenant.
  - **Ver como o cliente (somente leitura)**: ver abaixo.
- **Planos** — criar/editar preço mensal, limites (vazio =
  ilimitado), recursos e dias de graça; desativar p/ novas
  assinaturas. Slug é imutável depois de criado.
- **Auditoria** — `platform_audit_log` com filtro por ação (e por
  tenant via API): ações do vendedor e da régua automática (ator
  vazio = régua/webhook), incluindo emissão de impersonação.

## Modelo de dados (migration 0010)

- `plans` — nome, slug único, `price_cents` mensal, limites
  `max_tables/max_users/max_tenants_per_owner/max_cameras`
  (`NULL` = ilimitado, `0` = nenhum), recursos booleanos
  (`feature_delivery/cameras/estoque/financeiro/qr`), `grace_days`,
  `active`. Seed: **Trial** R$ 0 (50 mesas, 20 usuários, 3
  estabelecimentos/dono, 4 câmeras, todos os recursos), **Básico**
  R$ 99,90 (20/8/1/0; estoque+financeiro+QR, sem delivery/câmeras) e
  **Pro** R$ 199,90 (ilimitado, tudo). Preços são valores iniciais
  editáveis, não compromisso comercial.
- `subscriptions` — tenant, plano, status
  (`trial/ativa/inadimplente/cancelada/suspensa`), ciclo mensal,
  método de pagamento, `trial_ends_at`, `next_billing_at`, período
  corrente, `grace_days` (snapshot do plano na contratação),
  `cancelled_at`. Uma assinatura corrente por tenant (índice único
  parcial); canceladas ficam p/ histórico/churn.
- `subscription_invoices` — valor, vencimento, `paid_at`, status
  (`aberta/paga/vencida/cancelada`), método (`pix/cartao/boleto`),
  `provider` (`simulated` nesta fase), `external_id` único por
  provedor, descrição e instruções de pagamento.
- `billing_webhook_events` — idempotência do webhook por
  `(provider, event_id)`.
- `platform_audit_log` — ator (null = régua/webhook), ação, tenant
  alvo, detalhes JSON, quando.
- `tenant_notes` — notas internas do cliente.

`tenants.plan/trial_ends_at/status` seguem como **espelho
denormalizado** da assinatura (compatibilidade com o admin/web
anteriores); a fonte da verdade comercial é `subscriptions` +
`plans`, e `status` continua sendo a trava de acesso. Tenant novo
nasce com assinatura trial de **14 dias**. A migration faz backfill
de quem já existia: assinatura do plano que o tenant já tinha (trial
sem data ganha 14 dias da criação; plano pago entra `ativa` com
próxima cobrança em 30 dias — ninguém é cobrado retroativamente;
suspenso entra `suspensa`). Tenant legado sem assinatura é
regularizado na primeira leitura (`ensureTenantSubscription`, mesma
regra do backfill).

## Régua de cobrança

Motor em `services/api/src/billing.ts` (`evaluateBilling`, relógio
injetável igual ao motor de alertas), rodado pela varredura
periódica (`BILLING_SCAN_SECONDS`, padrão 3600; 0 desliga), pelo
botão do painel (`POST /admin/billing/evaluate`) e nos testes com
relógio injetado (`app.evaluateBilling(data)`):

1. **Trial vencido** sem plano pago → `inadimplente` (sem fatura:
   não há plano contratado; o admin troca o plano e gera a cobrança,
   ou estende o trial). *Decisão registrada*: trial expirado segue a
   régua (inadimplente → suspensão), não vira plano limitado.
2. **Ciclo mensal**: assinatura `ativa` de plano pago com
   `next_billing_at` alcançado → gera a fatura do ciclo (vence 3
   dias depois da virada) e avança o ciclo. Uma fatura por varredura
   (não empilha retroativas se a varredura ficou parada).
3. **Fatura aberta vencida** → fatura `vencida` + assinatura
   `inadimplente`. O acesso continua durante a graça.
4. **Inadimplente além da graça** (`grace_days` do plano/assinatura,
   padrão 7) → assinatura `suspensa` + tenant suspenso (todas as
   rotas do tenant respondem `403 TENANT_SUSPENDED`, dados
   preservados). A graça corre do vencimento mais antigo em aberto
   (ou do fim do trial, no trial vencido sem fatura).
5. **Fatura paga** (webhook ou baixa manual) → assinatura `ativa`,
   tenant reativado automaticamente, próximo ciclo em 1 mês.
6. **Cancelada** com período acabado → tenant suspenso.

Cada transição grava `platform_audit_log` (`billing.trial_expired`,
`billing.invoice_created`, `billing.invoice_overdue`,
`billing.subscription_suspended`, `billing.invoice_paid`, …) e
aparece no painel (inadimplentes, auditoria). Não há envio de
e-mail/WhatsApp de cobrança nesta fase.

### Webhook de cobrança

`POST /webhooks/billing/:provider`, HMAC-SHA256 do corpo cru no
header `x-signature` (mesmo padrão Pix/delivery). Sem
`BILLING_WEBHOOK_SECRET`, só o provedor `simulated` aceita, com o
segredo sandbox documentado `olho-certo-billing-sandbox-secret`.
Corpo: `{eventId, type: "invoice.paid", externalId, amountCents?,
method?, paidAt?}`. Idempotente por evento e por fatura já paga
(`duplicate: true`); assinatura inválida = 401; valor divergente =
400; fatura desconhecida = 404.

## Limites e recursos aplicados

Valem de verdade nas rotas do tenant, com **bypass p/ admin da
plataforma** (suporte/teste) e mensagens em português com convite de
upgrade:

- Criar **mesa/usuário** (adicionar membro, convidar, aceitar
  convite) ou **câmera** além do limite → `409 PLAN_LIMIT`.
- Criar **estabelecimento** além do limite por dono (maior limite
  entre os planos dos tenants que a pessoa possui) → `409
  PLAN_LIMIT`.
- **Recurso desligado** no plano → `403 PLAN_FEATURE` nas rotas do
  recurso: câmeras/zonas/regras/edge/simulador (`cameras`),
  delivery/canais/entregadores/clientes (`delivery`),
  ingredientes/estoque/ficha técnica (`estoque`), financeiro
  (`financeiro`) e token QR da mesa (`qr`). Nas rotas públicas
  (cardápio QR, delivery próprio, webhook de delivery) recurso
  desligado responde **404 genérico**; o edge de câmera recebe o
  403 de upgrade.

Downgrade não apaga dados: quem já tem mais mesas/usuários do que o
novo limite mantém o que tem, só não cria novos até voltar ao limite
ou fazer upgrade.

## Impersonação ("ver como o cliente")

Somente-leitura bem cercada — nunca escrita silenciosa:

- `POST /admin/tenants/:id/impersonate` emite token assinado de
  **15 minutos**, preso a **um** tenant e ao admin emissor.
- O servidor só aceita **GET/HEAD** com esse token; qualquer escrita
  responde `403 IMPERSONATION_READ_ONLY` (não é só esconder botão).
- Outro tenant e o painel `/admin/*` respondem **404** com esse
  token. Tenant suspenso pode ser lido (suporte).
- A emissão é registrada em `platform_audit_log`
  (`platform.impersonate_start`, `readOnly: true`).
- No web, a ficha mostra o resumo lido com o token sob um aviso
  visível de "visão somente leitura".

Limites honestos: dentro dos 15 minutos, quem tiver o token lê as
rotas GET daquele tenant (é a finalidade); não há revogação
individual antes do vencimento — trate o token como credencial
curta e não o compartilhe.

## Como plugar um gateway real depois

O adaptador é a interface `BillingProvider` em
`services/api/src/billing.ts` (`createCharge` devolve
`externalId` + instruções). Para Asaas/Stripe/Pagar.me:

1. **Conta e credenciais**: abrir conta PJ no gateway, habilitar
   Pix/boleto/cartão, guardar a chave de API no cofre de segredos
   (nunca no banco em claro; só referência, padrão `secret_ref` das
   integrações) e definir `BILLING_WEBHOOK_SECRET` com o segredo de
   webhook do gateway.
2. **Provedor real**: implementar `BillingProvider` chamando a API
   do gateway (criar cliente/assinatura ou cobrança avulsa por
   ciclo), gravando `provider` com o nome do gateway e o
   `external_id` dele na fatura. Decidir quem controla o ciclo: a
   régua daqui (cobrança avulsa por mês) ou a assinatura do gateway
   (aqui só espelha status/faturas via webhook).
3. **Webhook**: apontar o gateway p/ `POST /webhooks/billing/<nome>`
   adaptando o payload p/ `{eventId, type, externalId, amountCents}`
   (ou um tradutor por provedor na rota), mantendo HMAC +
   idempotência por evento. Tratar também estorno/chargeback e
   falha de cartão (hoje só `invoice.paid`).
4. **Conciliação**: rotina diária comparando faturas abertas com o
   extrato/API do gateway (webhook perdido não pode suspender
   cliente que pagou); divergência vira alerta no painel, não
   suspensão automática.
5. **Nota fiscal da assinatura**: emitir NFS-e do serviço (município
   do prestador) a cada fatura paga — provedor fiscal municipal ou
   o próprio gateway quando oferece; guardar número/link na fatura.
   Hoje não há emissão nenhuma.
6. **Comunicação**: e-mail/WhatsApp de cobrança (fatura gerada,
   vencendo, vencida, suspensão) depende de provedor de e-mail real
   (ver `docs/admin-e-dashboard.md`) — a régua já registra os
   eventos certos na auditoria p/ disparar os avisos.
7. **Cartão recorrente**: tokenização no gateway (nunca guardar
   número aqui), retentativas (dunning) e atualização de cartão
   expirado pelo cliente — exige tela de billing do próprio cliente,
   que ainda não existe (hoje só o admin opera cobrança).

## Pendências honestas

- Migration 0010 e o SQL novo do PgStore **não rodaram em PostgreSQL
  real neste ambiente** (sem Docker/Postgres aqui): rodar
  `npm run migrate` + smoke na máquina do Julio. MemoryStore e
  PgStore foram espelhados com a mesma semântica (inteiros em
  centavos, `timestamptz`, constraints espelhando a validação).
- Gateway, e-mail de cobrança e NFS-e da assinatura: simulados/
  inexistentes, como descrito acima.
- Sem tela de billing p/ o próprio cliente (trocar plano/cartão,
  baixar fatura): tudo é operado pelo admin no painel.
