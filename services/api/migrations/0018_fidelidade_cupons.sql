-- Olho Certo — fidelidade e cupons (item 4).
--
-- loyalty_settings: programa de pontos por estabelecimento (linha
-- opcional; sem linha valem os defaults de src/loyalty.ts). Tabela
-- própria, e não tenant_settings, para a cozinha não ler nem a
-- configuração. Guarda também o hash do token do link público de
-- consulta de saldo (só hash SHA-256, como QR/delivery/reservas).
-- `enabled` liga/desliga os PONTOS (ganho/resgate); cupons funcionam
-- de forma independente (a casa pode ter cupom sem programa).
--
-- loyalty_accounts: cliente identificado pelo telefone (único por
-- tenant, só dígitos). Saldo nunca negativo (CHECK). O código de
-- acesso p/ consultar saldo/resgatar no canal público fica só como
-- hash (access_code_hash); o código em claro aparece uma única vez
-- p/ a equipe entregar ao cliente (ou ao gerar um novo).
--
-- loyalty_movements: ganho/resgate/expiração/ajuste com comanda
-- vinculada e auditoria (created_by, reason). Ganho/ajuste positivo
-- é um LOTE: remaining_points é o que ainda não foi resgatado/
-- expirado e expires_at quando o lote vence (null = nunca). Resgate
-- e ajuste negativo consomem os lotes mais antigos primeiro (FIFO);
-- expiração zera o restante dos lotes vencidos. Saldo da conta é
-- sempre a soma dos remaining_points.
--
-- coupons: código único por tenant SEM diferenciar caixa (índice em
-- lower(code); gravado normalizado em maiúsculas). Percentual ou
-- valor fixo, compra mínima, validade, limite total e por cliente,
-- primeira compra, aniversário (dia ou mês), canais permitidos
-- (salao/qr/delivery) e telefone restrito opcional (cupom de retorno
-- gerado p/ um cliente sumido só vale p/ ele).
--
-- coupon_redemptions: um uso por comanda (UNIQUE tenant+order),
-- anti-reuso pelos limites conferidos na transação do store.
-- Cancelar a comanda marca 'reversed' e devolve os pontos resgatados
-- (movimento de ajuste de estorno); o snapshot na comanda fica.
--
-- orders ganha o snapshot do benefício: telefone identificado,
-- conta/cupom vinculados, desconto do cupom, pontos resgatados e
-- desconto deles, pontos ganhos no fechamento. discount_cents
-- continua sendo o desconto TOTAL (manual + cupom + pontos).
--
-- FKs compostas (tenant_id, id) impedem referência cruzada.

CREATE TABLE loyalty_settings (
  tenant_id             uuid PRIMARY KEY
                        REFERENCES tenants(id) ON DELETE CASCADE,
  enabled               boolean NOT NULL DEFAULT true,
  -- Pontos ganhos por real pago (total após descontos).
  points_per_real       numeric(8,2) NOT NULL DEFAULT 1
                        CHECK (points_per_real > 0
                               AND points_per_real <= 1000),
  -- Quanto vale 1 ponto no resgate, em centavos.
  point_value_cents     integer NOT NULL DEFAULT 5
                        CHECK (point_value_cents BETWEEN 1 AND 100000),
  -- Mínimo de pontos p/ poder resgatar.
  min_redeem_points     integer NOT NULL DEFAULT 100
                        CHECK (min_redeem_points BETWEEN 1 AND 10000000),
  -- Dias até o lote de pontos expirar; NULL = nunca expira.
  points_expiry_days    integer
                        CHECK (points_expiry_days IS NULL
                               OR points_expiry_days BETWEEN 1 AND 3650),
  -- Cupom + resgate de pontos na mesma comanda pode?
  allow_combine_coupon_points boolean NOT NULL DEFAULT true,
  -- Hash do token do link público de saldo (interno; nunca exposto).
  public_token_hash     text,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX loyalty_settings_public_token_idx
  ON loyalty_settings (public_token_hash)
  WHERE public_token_hash IS NOT NULL;

CREATE TABLE loyalty_accounts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Só dígitos (normalizePhone), como customers.phone.
  phone             text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  name              text CHECK (name IS NULL
                                OR char_length(name) BETWEEN 1 AND 120),
  -- Aniversário opcional (cupom de aniversário usa dia/mês).
  birthday          date,
  points_balance    integer NOT NULL DEFAULT 0
                    CHECK (points_balance >= 0),
  total_spent_cents bigint NOT NULL DEFAULT 0
                    CHECK (total_spent_cents >= 0),
  purchases_count   integer NOT NULL DEFAULT 0
                    CHECK (purchases_count >= 0),
  last_purchase_at  timestamptz,
  -- Hash do código de acesso do cliente (interno; nunca exposto).
  access_code_hash  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, phone)
);
CREATE INDEX loyalty_accounts_last_purchase_idx
  ON loyalty_accounts (tenant_id, last_purchase_at);

CREATE TABLE loyalty_movements (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Ordem de inserção (created_at pode empatar no mesmo ato).
  seq              bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id       uuid NOT NULL,
  order_id         uuid,
  type             text NOT NULL
                   CHECK (type IN ('ganho', 'resgate',
                                   'expiracao', 'ajuste')),
  -- Com sinal: ganho/ajuste+ positivo; resgate/expiração/ajuste-
  -- negativo. Nunca zero.
  points           integer NOT NULL CHECK (points <> 0),
  balance_after    integer NOT NULL CHECK (balance_after >= 0),
  -- Lote (ganho/ajuste positivo): restante ainda válido.
  remaining_points integer NOT NULL DEFAULT 0
                   CHECK (remaining_points >= 0),
  expires_at       timestamptz,
  reason           text CHECK (reason IS NULL
                               OR char_length(reason) <= 500),
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, account_id)
    REFERENCES loyalty_accounts (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE SET NULL (order_id),
  -- Um ganho por comanda (fechar duas vezes não credita duas vezes).
  CHECK (remaining_points <= GREATEST(points, 0))
);
CREATE UNIQUE INDEX loyalty_movements_earn_order_idx
  ON loyalty_movements (tenant_id, order_id)
  WHERE type = 'ganho' AND order_id IS NOT NULL;
CREATE INDEX loyalty_movements_account_idx
  ON loyalty_movements (tenant_id, account_id, created_at DESC);
CREATE INDEX loyalty_movements_expiry_idx
  ON loyalty_movements (tenant_id, expires_at)
  WHERE remaining_points > 0 AND expires_at IS NOT NULL;

CREATE TABLE coupons (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Normalizado em maiúsculas pela API; único sem diferenciar caixa.
  code              text NOT NULL
                    CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{2,39}$'),
  description       text NOT NULL DEFAULT ''
                    CHECK (char_length(description) <= 500),
  discount_type     text NOT NULL
                    CHECK (discount_type IN ('percent', 'fixed')),
  -- percent: percentual (0-100); fixed: centavos.
  discount_value    numeric(12,2) NOT NULL CHECK (discount_value > 0),
  min_order_cents   integer NOT NULL DEFAULT 0
                    CHECK (min_order_cents >= 0),
  starts_at         timestamptz,
  ends_at           timestamptz,
  total_limit       integer
                    CHECK (total_limit IS NULL OR total_limit >= 1),
  per_customer_limit integer
                    CHECK (per_customer_limit IS NULL
                           OR per_customer_limit >= 1),
  first_purchase_only boolean NOT NULL DEFAULT false,
  birthday_only     boolean NOT NULL DEFAULT false,
  -- 'day': só no dia do aniversário; 'month': o mês inteiro.
  birthday_window   text NOT NULL DEFAULT 'month'
                    CHECK (birthday_window IN ('day', 'month')),
  -- Canais permitidos: subconjunto não-vazio de salao/qr/delivery.
  channels          text[] NOT NULL DEFAULT ARRAY['salao','qr','delivery']
                    CHECK (cardinality(channels) >= 1
                           AND channels <@ ARRAY['salao','qr','delivery']),
  -- Cupom de retorno: só este telefone pode usar.
  restricted_phone  text
                    CHECK (restricted_phone IS NULL
                           OR restricted_phone ~ '^[0-9]{8,15}$'),
  active            boolean NOT NULL DEFAULT true,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at),
  CHECK (discount_type <> 'percent' OR discount_value <= 100)
);
CREATE UNIQUE INDEX coupons_tenant_code_idx
  ON coupons (tenant_id, lower(code));

CREATE TABLE coupon_redemptions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  coupon_id      uuid NOT NULL,
  order_id       uuid NOT NULL,
  loyalty_account_id uuid,
  -- Telefone identificado no uso (limite por cliente/primeira compra).
  phone          text CHECK (phone IS NULL OR phone ~ '^[0-9]{8,15}$'),
  channel        text NOT NULL
                 CHECK (channel IN ('salao', 'qr', 'delivery')),
  discount_cents integer NOT NULL CHECK (discount_cents >= 0),
  status         text NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active', 'reversed')),
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  reversed_at    timestamptz,
  UNIQUE (tenant_id, id),
  -- Um cupom por comanda, e a comanda não reusa outro depois.
  UNIQUE (tenant_id, order_id),
  FOREIGN KEY (tenant_id, coupon_id)
    REFERENCES coupons (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, loyalty_account_id)
    REFERENCES loyalty_accounts (tenant_id, id)
    ON DELETE SET NULL (loyalty_account_id)
);
CREATE INDEX coupon_redemptions_coupon_idx
  ON coupon_redemptions (tenant_id, coupon_id, status);
CREATE INDEX coupon_redemptions_phone_idx
  ON coupon_redemptions (tenant_id, coupon_id, phone, status);

-- Snapshot do benefício na comanda (0018). discount_cents segue
-- sendo o total; o desconto manual é o restante.
ALTER TABLE orders
  ADD COLUMN customer_phone text
    CHECK (customer_phone IS NULL
           OR customer_phone ~ '^[0-9]{8,15}$'),
  ADD COLUMN loyalty_account_id uuid,
  ADD COLUMN coupon_id uuid,
  ADD COLUMN coupon_code text
    CHECK (coupon_code IS NULL OR char_length(coupon_code) <= 40),
  ADD COLUMN coupon_discount_cents integer NOT NULL DEFAULT 0
    CHECK (coupon_discount_cents >= 0),
  ADD COLUMN loyalty_points_redeemed integer NOT NULL DEFAULT 0
    CHECK (loyalty_points_redeemed >= 0),
  ADD COLUMN loyalty_discount_cents integer NOT NULL DEFAULT 0
    CHECK (loyalty_discount_cents >= 0),
  ADD COLUMN loyalty_points_earned integer NOT NULL DEFAULT 0
    CHECK (loyalty_points_earned >= 0),
  ADD FOREIGN KEY (tenant_id, loyalty_account_id)
    REFERENCES loyalty_accounts (tenant_id, id)
    ON DELETE SET NULL (loyalty_account_id),
  ADD FOREIGN KEY (tenant_id, coupon_id)
    REFERENCES coupons (tenant_id, id) ON DELETE SET NULL (coupon_id);
CREATE INDEX orders_customer_phone_idx
  ON orders (tenant_id, customer_phone, status)
  WHERE customer_phone IS NOT NULL;
