# Fidelidade e cupons (migration 0018)

Programa de pontos + cupons por estabelecimento, validados sempre no
servidor. Cliente identificado por telefone ganha pontos ao fechar a
comanda (PDV, cardápio QR ou delivery) e resgata como desconto;
cupons têm regras completas anti-abuso. Gestão em **Fidelidade e
Cupons** no menu Gestão.

## Modelo

- `loyalty_settings` (por tenant): `enabled`, `points_per_real`,
  `point_value_cents` (valor de 1 ponto no resgate),
  `min_redeem_points`, `points_expiry_days` (null = nunca expira),
  `allow_combine_coupon_points`, `public_token_hash` (link de saldo).
  Padrão: ligado, 1 ponto/R$ 1, ponto vale R$ 0,05, mínimo 100
  pontos, expiração 180 dias, cupom + pontos pode combinar.
  `enabled` liga/desliga **os pontos** (ganho e resgate); cupons
  funcionam independentemente.
- `loyalty_accounts`: único por `(tenant, telefone)`, nome,
  aniversário opcional, saldo (nunca negativo), total gasto, nº de
  compras, última compra, `access_code_hash` (código de acesso).
- `loyalty_movements`: `ganho` / `resgate` / `expiracao` / `ajuste`,
  pontos com sinal, saldo após, comanda vinculada, motivo e autor.
  Ganho/ajuste positivo é um **lote** (`remaining_points`,
  `expires_at`); resgate/ajuste negativo consome os lotes mais
  antigos primeiro (FIFO); expiração zera lotes vencidos. Um ganho
  por comanda (índice único parcial) — fechar de novo não duplica.
- `coupons`: código único por tenant **case-insensitive** (guardado
  em maiúsculas), percentual ou valor fixo, compra mínima, validade
  início/fim, limite total e por cliente, só primeira compra, só
  aniversário (janela dia ou mês), canais permitidos
  (`salao`/`qr`/`delivery`), telefone restrito opcional, ativo.
- `coupon_redemptions`: uso por comanda/cliente/canal, único por
  comanda, `active`/`reversed` (anti-reuso; estorno libera o uso).
- Snapshot na comanda (`orders`): `customer_phone`, conta, cupom +
  desconto do cupom, pontos resgatados + desconto, pontos ganhos.
  `discount_cents` continua sendo o desconto **total** (manual +
  cupom + pontos); a API expõe também `manualDiscountCents`.

## Regras

- **Ganho**: `floor(totalPago / 100 × pointsPerReal)` sobre o total
  pago após descontos, ao fechar qualquer comanda identificada por
  telefone — PDV (telefone no fechamento ou identificação prévia),
  QR individual/coletivo identificado, delivery próprio e canais
  externos (o telefone do cliente já vai na comanda). Atualiza total
  gasto/compras/última compra. Programa desligado não ganha.
- **Resgate**: exige telefone, programa ligado, mínimo configurado e
  saldo (líquido de lotes vencidos). Desconto =
  pontos × valor do ponto. Pontos acima do restante da conta são
  recusados (cliente não queima ponto à toa).
- **Cupom**: validação completa no servidor — existe, ativo, canal,
  janela de validade, compra mínima, telefone restrito, primeira
  compra pelo histórico do telefone, aniversário no dia/mês
  (data local `America/Sao_Paulo`, exige aniversário cadastrado),
  limite total e por cliente (usos ativos). Cupom fixo maior que a
  compra é limitado à base.
- **Base do benefício**: subtotal dos itens; no delivery, sem a taxa
  de entrega. Desconto nunca passa da base — total nunca negativo.
  Desconto manual + cupom + pontos acima do subtotal é recusado no
  fechamento com mensagem clara.
- **Combinação**: cupom + pontos juntos só se
  `allow_combine_coupon_points` estiver ligado.
- **Aplicação**: na comanda aberta (equipe ou QR) ou direto no
  fechamento/delivery. Validação e gravação acontecem na mesma
  operação/transação do fechamento (lock por tenant + conta
  `FOR UPDATE` no PostgreSQL); se a cotação mudar entre conferir e
  fechar, aborta com 409. Um benefício por comanda; benefício não
  muda após pagamento registrado.
- **Estorno**: remover o benefício ou cancelar a comanda marca o uso
  do cupom como `reversed` (libera limites) e devolve os pontos via
  movimento `ajuste` com motivo de estorno. Aplicar → remover →
  aplicar → cancelar na mesma comanda não duplica nem bloqueia.
- **Expiração**: preguiçosa (preview, aplicação, leitura de conta/
  saldo, sumidos) + varredura periódica existente por tenant.

## Saldo público seguro (telefone + código)

Desenho anti-enumeração — **saldo nunca só com telefone**:

- Cada conta tem um **código de acesso** de 8 caracteres (sem
  caracteres ambíguos); o banco guarda só o hash SHA-256.
- O cliente consulta em `/fidelidade/:token` (link/QR da casa, token
  opaco com só hash no banco; gerar outro invalida o anterior)
  informando **telefone + código**. Telefone inexistente e código
  errado retornam a mesma mensagem genérica; falhas têm rate-limit
  (10/15 min por IP+tenant+telefone, depois 429).
- Resgatar pontos no QR/delivery também exige o código — ninguém
  gasta ponto alheio digitando o telefone. Identificar no QR sem
  código só confirma o telefone mascarado, sem saldo; com código,
  mostra o saldo.
- O código em claro só aparece uma vez: criação manual pela gestão,
  reset pela gestão, ou conta criada pela equipe com o cliente
  presente (identificação/fechamento no PDV). Canal público nunca
  recebe código novo. O front público não guarda o código no
  aparelho.
- Logs mascaram `/public/loyalty/[token]`; auditoria de fidelidade
  não grava telefone/código em claro.

## Gestão e papéis

- **Dono/gerente** (senha completa): configuração, link de saldo,
  cupons CRUD (excluir cupom já usado retorna 409 — desative),
  clientes com busca/saldo/histórico, ajuste manual com motivo,
  reset de código, clientes sumidos.
- **Caixa/garçom**: leem a configuração, conferem (preview),
  identificam cliente e aplicam/removem benefício na comanda.
- **Cozinha**: sem acesso (403 na API, tela restrita no front).
- **Sessão PIN**: opera/aplica no terminal, mas não gerencia
  (config, link, cupons, clientes, sumidos bloqueados).
- Isolamento por tenant: não-membro recebe 404; cupom/conta de
  outro tenant não existem.

### Clientes sumidos e cupom de retorno

Lista quem já comprou e não volta há X dias (configurável). O botão
gera um cupom único `VOLTA-XXXXXX`, restrito àquele telefone, limite
total/por cliente 1, validade configurável, e devolve uma **mensagem
pronta para copiar** (WhatsApp manual — nenhum envio real é feito;
adaptadores externos seguem simulados).

## Offline

Cupom e resgate **não validam offline** (saldo, limites e validade
são do servidor): a UI desabilita os campos sem conexão com aviso
honesto, e se um fechamento offline chegar na sincronização com
cupom/pontos, a operação é **rejeitada com aviso** — a comanda
continua aberta, nenhum desconto é aplicado no escuro. O telefone
pode ser informado offline: os pontos de ganho entram na
sincronização.

## LGPD

`anonymizeCustomer` também anonimiza a conta de fidelidade do mesmo
telefone, o `customer_phone` das comandas e o telefone nos usos de
cupom, nos dois stores.

## Rotas principais

- Gestão/equipe: `GET/PUT /tenants/:id/loyalty/config`,
  `GET/POST /tenants/:id/loyalty/public-token`,
  `GET/POST/PATCH/DELETE /tenants/:id/loyalty/coupons[/:id]`,
  `GET/POST/PATCH /tenants/:id/loyalty/accounts[/:id]`,
  `POST .../accounts/:id/adjust`, `POST .../accounts/:id/access-code`,
  `GET /tenants/:id/loyalty/lapsed?days=30`,
  `POST .../accounts/:id/return-coupon`,
  `POST /tenants/:id/loyalty/preview`,
  `POST/DELETE /tenants/:id/orders/:id/benefits`,
  `POST /tenants/:id/orders/:id/identify`.
  Fechamento aceita `customerPhone/customerName/customerBirthday/
  couponCode/redeemPoints`.
- QR público: `settings.loyalty` no menu;
  `POST /public/menu/:token/loyalty/identify|preview|apply`,
  `DELETE /public/menu/:token/loyalty/apply`.
- Delivery público: `config.loyalty`;
  `POST /public/delivery/:token/loyalty/preview` (subtotal calculado
  no servidor); criação aceita `couponCode/redeemPoints/loyaltyCode/
  birthday`; tracking mostra desconto/cupom/pontos.
- Saldo público: `GET /public/loyalty/:token`,
  `POST /public/loyalty/:token/balance` com `{ phone, code }`.

## Testes e limitações

- `services/api/test/fidelidade-cupons.test.ts`: 12 testes —
  config/papéis/CRUD, ganho/resgate/mínimo/saldo/ajuste, expiração
  por lote, regras do cupom (mínimo, validade, canal, limites,
  primeira compra, aniversário dia/mês, restrito, reuso), aplicar/
  remover/estorno, QR, delivery, saldo público anti-enumeração +
  rate-limit, sumidos/cupom de retorno, offline, isolamento e
  programa desligado.
- **Limitação**: neste ambiente não há PostgreSQL/Docker, então a
  migration 0018 e o `PgStore` foram revisados manualmente e os
  testes automatizados rodam no `MemoryStore` (mesmo padrão dos
  itens anteriores). Validar na máquina do Julio: migrate do zero e
  um fluxo completo (fechar com telefone → resgatar → cupom) contra
  o PostgreSQL real.
