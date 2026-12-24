# Dashboard, admin da plataforma, convites e recuperação de senha

Camada de gestão entregue em 22/12/2026 (entre as fases 4 e 5 do roadmap):
dashboard interativo do estabelecimento, admin da plataforma (visão do dono
do SaaS), convite de membro por link e recuperação de senha. Migration
`0006_platform_dashboard_invites.sql`; 36 testes de API passando.

## Dashboard do estabelecimento

Tela inicial do web (substitui o resumo simples). API:
`GET /tenants/:tenantId/dashboard?range=hoje|7d|30d&tz=America/Sao_Paulo`
(`tz` opcional; o web manda o fuso do navegador).

- **Quem vê**: dono/gerente qualquer período; caixa só `hoje`; garçom e
  cozinha não acessam (403) e veem uma home de atalhos.
- **O que mostra**: vendas do período com variação % vs. período anterior
  comparável, comandas fechadas, ticket médio, comandas abertas agora e
  valor em aberto, mesas ocupadas/total, caixa aberto e valor esperado,
  gráfico de barras de vendas por hora (hoje, todas as horas até agora) ou
  por dia (7/30 dias), top 5 produtos, vendas por forma de pagamento
  (dinheiro líquido de troco — a soma bate com as vendas) e cozinha/bar
  (itens por status nas comandas abertas + tempo médio de preparo do
  período, `readyAt − startedAt`).
- **Atualização**: ao vivo pelo SSE existente (debounce) + botão Atualizar.
- Períodos são dias de calendário no fuso; vendas = comandas fechadas pelo
  total cobrado. Valores sempre em centavos na API.

## Admin da plataforma

Visão do dono do Olho Certo sobre todos os estabelecimentos. Rotas
`/admin/*`, só para `users.platform_role = 'admin'`; qualquer outro usuário
autenticado recebe **404** (a existência do admin não é revelada).

- `GET /admin/overview` — tenants por status/plano, usuários, comandas e
  volume hoje/30 dias (janela em `America/Sao_Paulo`).
- `GET /admin/tenants?search=&status=&plan=&page=&pageSize=` — busca por
  nome/slug, filtros e paginação; cada item traz dono, nº de membros e
  mesas, última atividade e vendas de 30 dias.
- `GET /admin/tenants/:id` — detalhe + membros.
- `PATCH /admin/tenants/:id` `{status?, plan?, trialEndsAt?}` — suspender/
  reativar e trocar plano/trial; cada campo alterado gera auditoria
  (`admin.tenant_update` com de/para).

No web, o item de menu **Admin** (selo "Plataforma") só aparece para admin;
suspender pede confirmação. O admin é alcançável mesmo sem estabelecimento
próprio ou com o tenant ativo suspenso (para poder reativar).

### Como virar admin (bootstrap)

Não existe endpoint público para virar admin. Defina no ambiente da API:

```bash
PLATFORM_ADMIN_EMAILS=julio@exemplo.com,outra@exemplo.com
```

A lista (case-insensitive) só promove quem entrar com **login Google de
e-mail verificado** igual a um dos endereços (auditoria
`platform.admin_promote`); cadastro/login por senha **não** promove —
era o alto pendente da auditoria de segurança, fechado em
[login-google.md](login-google.md). Instalação nova, portanto, exige o
Google configurado para o primeiro admin; quem já é admin continua. Para tirar o acesso, remova o e-mail da lista e
ajuste `platform_role` no banco — a promoção não é revertida sozinha.

### Planos e status do tenant

- `tenants.plan`: `trial` (padrão) | `basico` | `pro`, com `trial_ends_at`
  opcional. Por enquanto é **informativo**: sem suspensão automática por
  trial vencido e sem limites por plano — cobrança/assinatura é fase futura.
- `tenants.status`: `active` | `suspended`. Suspenso: todas as rotas
  `/tenants/:id/*` retornam `403 {error:{code:"TENANT_SUSPENDED"}}` para
  membros (não-membro continua 404); login, `GET /me`, lista de tenants e
  `/admin/*` funcionam, e nenhum dado é apagado. O web mostra tela clara de
  "estabelecimento suspenso" com opção de trocar de estabelecimento ou sair.
  Rotas públicas (cardápio QR, validar/aceitar convite) **não** são
  bloqueadas pela suspensão nesta entrega — decisão de produto em aberto.

## Convite de membro por link

Na tela Equipe (dono/gerente; só dono convida dono): informe e-mail e papel,
a API gera um token único (só o hash fica no banco, validade de 7 dias) e o
web mostra o link `{origem}/convite/<token>` para copiar e compartilhar —
**o link só aparece na criação** e não é enviado por e-mail.

- Novo convite para o mesmo e-mail revoga o pendente anterior; convidar quem
  já é membro retorna 409; gerente não revoga convite de dono.
- `GET /public/invites/:token` valida e mostra estabelecimento/papel/e-mail;
  inválido, expirado, revogado ou usado = 404 genérico.
- Aceitar exige login/cadastro com **o mesmo e-mail** do convite (outro
  e-mail = 403) e cria a membership. Como o cadastro também cria um
  estabelecimento próprio, a tela de convite explica isso e conclui o aceite
  em seguida, sem sair da página.
- Pendentes aparecem na tela Equipe com validade e botão de revogar.

## Recuperação de senha e adaptador de e-mail

- `POST /auth/forgot {email}` responde sempre `200 {ok:true}` (não revela se
  o e-mail existe). Se existir, gera token (hash no banco, 1 hora, só o mais
  novo vale) e "envia" pelo adaptador de e-mail.
- O link é `{APP_BASE_URL}/redefinir-senha/<token>`; o web também aceita o
  formato `/reset-password?token=...` na mesma página.
- `POST /auth/reset {token, newPassword}` troca a senha (mesma política do
  cadastro), consome o token e **revoga todos os refresh tokens** do usuário
  (access token já emitido vale até expirar, ≤ 15 min). Token inválido,
  expirado ou reusado = 400 genérico. Rate-limit em forgot/reset.
- **Adaptador de e-mail** (`services/api/src/email.ts`): interface
  `EmailAdapter` + `LogEmailAdapter` simulado. Fora de produção, o link é
  escrito no log do servidor (dev). Em produção (`NODE_ENV=production`) sem
  provedor configurado, **o link não sai** — só um aviso no log, sem token
  nem e-mail. Para valer em produção, implemente um `EmailAdapter` real
  (SMTP/SES/Resend/etc.) e injete na criação do app; nenhum outro código
  muda. Variáveis: `APP_BASE_URL`, `NODE_ENV` (ver `.env.example` da API).

## Pendências honestas

- PostgreSQL ainda não exercitado neste ambiente: migration 0006 e o SQL
  novo do PgStore precisam rodar contra PG 16 real (`npm run migrate` +
  smoke) na máquina do Julio.
- E-mail real, cobrança de plano, limites por plano e suspensão automática
  de trial: fora desta entrega.
- Hospedagem do web precisa de fallback de SPA também para `/convite/*` e
  `/redefinir-senha/*` (além de `/menu/*`).

## Atualização (painel do vendedor, migration 0010)

O admin básico descrito acima virou o **painel Plataforma**
(visão do vendedor): planos com preço/limites/recursos, assinaturas,
faturas de cobrança **simulada** com régua automática
(trial → inadimplente → graça → suspensão → pagamento reativa),
limites aplicados nas rotas do tenant, métricas (MRR, receita do
mês, trials, inadimplentes, churn, crescimento), ficha do cliente
com notas internas, auditoria da plataforma e "ver como o cliente"
somente-leitura. As rotas antigas (`/admin/overview`,
`/admin/tenants`, PATCH) seguem funcionando; `tenants.plan` deixou
de ser enum fechado (é o slug de um plano cadastrado). Detalhes,
régua, limites e como plugar gateway real:
[`docs/plataforma-vendedor.md`](plataforma-vendedor.md).
