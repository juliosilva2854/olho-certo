# Olho Certo — arquitetura

> *Seu salão, no olho certo.* Sistema completo de PDV/gestão para bares,
> restaurantes e lanchonetes, multi-estabelecimento desde a fundação, com o
> diferencial de visão computacional no salão (câmera local + alertas).
> Blueprint de produto: `../README.md`. Identidade: `nome-e-identidade.md`.

## Stack

| Camada | Tecnologia | Observação |
|---|---|---|
| API | TypeScript + Node 24 + Fastify | monólito modular; módulos por domínio |
| Banco | PostgreSQL 16 | fonte da verdade; migrations SQL versionadas |
| Cache/filas | Redis 7 | entra na fase 3+ (filas, rate-limit distribuído, pub/sub) |
| Web | React (PWA) | fase seguinte; caixa, garçom, KDS, QR do cliente |
| Câmera | Python (edge local) | RTSP/ONVIF na rede do cliente; sobem só eventos |
| Tempo real | SSE (ticket curto) | fase 3; Redis pub/sub quando houver >1 instância |

Sem Docker o código roda igual: API e testes só precisam de Node 24; o
PostgreSQL pode ser local ou o `docker-compose.yml` da raiz (máquina do Julio).

## Multi-tenant

- **Tenant = estabelecimento** (uma loja). Uma rede/franquia tem vários
  tenants; não existe "empresa guarda-chuva" na fundação — se precisar,
  entra como agrupamento acima do tenant sem mudar as tabelas de negócio.
- **Usuário é global** (um login, um e-mail). O vínculo com cada
  estabelecimento é uma **membership** com papel próprio por tenant:
  `owner` (dono), `manager` (gerente), `cashier` (caixa), `waiter` (garçom),
  `kitchen` (cozinha). A mesma pessoa pode ser owner de um bar e waiter de outro.
- **Isolamento**: toda tabela de negócio tem `tenant_id NOT NULL` com FK para
  `tenants`, índice começando por `tenant_id` e, onde há relação entre tabelas
  de negócio, FK composta `(tenant_id, fk_id)` — o banco impede ligar um
  produto do tenant A a uma categoria do tenant B.
- **Regra de ouro**: a API **nunca confia em `tenant_id` vindo do cliente**
  (body/query). O tenant da requisição vem da rota validada contra a
  membership do usuário autenticado (token → usuário → membership → papel).
  Quem não é membro recebe `404` (não vaza existência do estabelecimento);
  quem é membro sem papel suficiente recebe `403`.
- Autorização por papel é checada na rota/serviço, nunca só no front.
  Regras da fundação: só `owner`/`manager` gerenciam membros; só `owner`
  concede/remove o papel `owner`; o **último owner não pode ser removido nem
  rebaixado** (tenant nunca fica sem dono).

## Autenticação

- **Access token**: JWT HS256 curto (15 min), claims mínimas (`sub`, `iat`,
  `exp`). Não carrega tenant nem papel — papel é lido da membership a cada
  requisição, então rebaixar/remover alguém vale na hora, sem esperar o
  token expirar.
- **Refresh token**: opaco (32 bytes aleatórios), validade 30 dias, guardado
  no banco **só como hash SHA-256**. **Rotativo**: cada uso emite um novo e
  revoga o anterior (`replaced_by_id` liga a cadeia). Reuso de refresh já
  revogado = sinal de roubo → revoga **todos** os refresh tokens do usuário
  e exige login de novo. Logout revoga o refresh apresentado.
- **Senha**: scrypt (`node:crypto`, N=16384, r=8, p=1, salt aleatório de
  16 bytes), formato versionado `scrypt$N$r$p$salt$hash` para permitir
  subir os parâmetros depois. Comparação em tempo constante.
- Login com rate-limit por IP+e-mail (memória do processo na fundação;
  Redis quando houver mais de uma instância). Erro de login é genérico
  (não revela se o e-mail existe).
- Convite de membro na fundação: adiciona usuário **já cadastrado** pelo
  e-mail. Fluxo de convite por e-mail/link para quem ainda não tem conta
  entra em fase posterior (precisa de envio de e-mail transacional).

## Módulos e roadmap em fases

1. **Fundação/auth** ✅: tenants, usuários, memberships/papéis,
   login/refresh/logout, auditoria, healthcheck; schema-base de catálogo e
   salão já modelado (tabelas da fase 2).
2. **Catálogo + salão** ✅: CRUD de categorias/produtos, áreas e mesas com
   mapa configurável, web React (login, troca de estabelecimento, cadastros).
3. **Pedidos/PDV/KDS** ✅: comandas mesa/balcão/retirada/delivery, itens com
   snapshot/praça/status, KDS, fechamento (desconto, taxa, divisão,
   pagamentos, troco), caixa (abertura/sangria/suprimento/fechamento),
   cardápio QR público por mesa e tempo real via SSE com ticket HMAC de
   60s (sem Redis por ora; barramento em memória por processo, evolução
   para pub/sub documentada em `services/api/src/events.ts`).
4. **Pagamentos/fiscal (adaptadores)** ✅: configuração por tenant (só
   `secret_ref`), Pix com BR Code/CRC e webhook HMAC idempotente, TEF,
   NFC-e/SAT/MFE com DANFE simplificado e fila ESC/POS — interfaces
   plugáveis com provedores **simulados (sandbox)**; o que falta para os
   reais está em `integracoes.md`.
5. **Câmera/alertas** ✅: edge Python RTSP/ONVIF, zonas por mesa, motor
   de regras ligado aos eventos reais, painel de alertas. Vídeo fica na
   rede do cliente; sobem só eventos.
6. **Delivery/estoque/financeiro** ✅: canais iFood/99Food/WhatsApp
   simulados (webhook HMAC idempotente + simulador) e delivery próprio
   funcional (link público), pedidos como comandas integradas ao KDS,
   estoque com ficha técnica/custo médio/CMV, financeiro com
   DRE/fluxo/contas/vendas por canal/CSV (migration 0009; ver
   `delivery-estoque-financeiro.md`). Fidelidade e multi-loja
   avançado/BI ficam para evolução.

## Offline-first (futuro, desenhado desde já)

Caixa e garçom não podem parar se a internet cair. Direção: PWA com fila
local de operações (outbox) e IDs gerados no cliente (UUID), API idempotente
por `client_operation_id`, sincronização ao reconectar e resolução de
conflito por regra de negócio (pedido é append-only; status usa relógio do
servidor). A fundação já usa UUID em todas as chaves para não bloquear isso.
Entra de verdade na fase 3, junto com pedidos.

## Convenções

- Dinheiro em **centavos inteiros** (`price_cents`), nunca float.
- Erros da API padronizados: `{ "error": { "code", "message", "details?" } }`.
- Toda ação sensível grava `audit_log` (quem, tenant, ação, metadados).
- Migrations SQL numeradas e imutáveis em `services/api/migrations/`;
  nunca editar migration já aplicada — criar a próxima.
- Segredos só por variável de ambiente (`.env.example` documenta as chaves).
