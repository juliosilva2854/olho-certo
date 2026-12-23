-- Olho Certo — fase 3: comandas/pedidos, itens (KDS), pagamentos,
-- caixa (sessões/movimentos) e token QR da mesa.
-- Toda tabela de negócio tem tenant_id; FKs compostas (tenant_id, id)
-- impedem referências cruzadas entre estabelecimentos. Dinheiro em
-- centavos inteiros. Percentuais em numeric(5,2) (ex.: 10.00 = 10%).

-- Token QR da mesa: guarda só o hash SHA-256 do token opaco. O token em
-- claro só aparece na geração/rotação; não dá para recuperá-lo depois.
ALTER TABLE dining_tables ADD COLUMN qr_token_hash text;
CREATE UNIQUE INDEX dining_tables_qr_token_hash_key
  ON dining_tables (qr_token_hash) WHERE qr_token_hash IS NOT NULL;

CREATE TABLE cash_sessions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  status               text NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open','closed')),
  opening_float_cents  integer NOT NULL DEFAULT 0
                       CHECK (opening_float_cents >= 0),
  counted_cents        integer CHECK (counted_cents IS NULL OR counted_cents >= 0),
  opened_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  closed_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
-- Uma sessão de caixa aberta por estabelecimento.
CREATE UNIQUE INDEX cash_sessions_one_open_per_tenant
  ON cash_sessions (tenant_id) WHERE status = 'open';
CREATE INDEX cash_sessions_tenant_idx
  ON cash_sessions (tenant_id, opened_at DESC);

CREATE TABLE orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type                text NOT NULL
                      CHECK (type IN ('table','counter','takeout','delivery')),
  status              text NOT NULL DEFAULT 'open'
                      CHECK (status IN ('open','closed','cancelled')),
  table_id            uuid,
  customer_name       text CHECK (customer_name IS NULL
                                  OR char_length(customer_name) BETWEEN 1 AND 120),
  waiter_id           uuid REFERENCES users(id) ON DELETE SET NULL,
  cash_session_id     uuid,
  bill_requested_at   timestamptz,
  -- Valores do fechamento (centavos); em comanda aberta ficam zerados e
  -- o subtotal é calculado dos itens não cancelados.
  discount_cents      integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  discount_percent    numeric(5,2)
                      CHECK (discount_percent IS NULL
                             OR discount_percent BETWEEN 0 AND 100),
  service_fee_percent numeric(5,2) NOT NULL DEFAULT 0
                      CHECK (service_fee_percent BETWEEN 0 AND 100),
  service_fee_cents   integer NOT NULL DEFAULT 0 CHECK (service_fee_cents >= 0),
  subtotal_cents      integer NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  total_cents         integer NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  split_count         integer NOT NULL DEFAULT 1 CHECK (split_count >= 1),
  change_cents        integer NOT NULL DEFAULT 0 CHECK (change_cents >= 0),
  cancel_reason       text CHECK (cancel_reason IS NULL
                                  OR char_length(cancel_reason) <= 500),
  opened_at           timestamptz NOT NULL DEFAULT now(),
  closed_at           timestamptz,
  cancelled_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id)
    REFERENCES dining_tables (tenant_id, id) ON DELETE SET NULL (table_id),
  FOREIGN KEY (tenant_id, cash_session_id)
    REFERENCES cash_sessions (tenant_id, id) ON DELETE SET NULL (cash_session_id),
  CHECK (type <> 'table' OR table_id IS NOT NULL),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
-- Uma comanda aberta por mesa (a API devolve 409 com o orderId existente;
-- este índice é a rede de segurança contra corrida).
CREATE UNIQUE INDEX orders_one_open_per_table
  ON orders (tenant_id, table_id)
  WHERE status = 'open' AND table_id IS NOT NULL;
CREATE INDEX orders_tenant_status_idx
  ON orders (tenant_id, status, opened_at DESC);
CREATE INDEX orders_tenant_cash_session_idx
  ON orders (tenant_id, cash_session_id) WHERE cash_session_id IS NOT NULL;

CREATE TABLE order_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id         uuid NOT NULL,
  -- Snapshot do produto no lançamento: nome/preço/praça não mudam se o
  -- catálogo mudar depois. product_id pode sumir (produto excluído).
  product_id       uuid,
  product_name     text NOT NULL CHECK (char_length(product_name) BETWEEN 1 AND 120),
  unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
  quantity         integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  note             text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  station          text NOT NULL
                   CHECK (station IN ('kitchen','bar','counter','none')),
  status           text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','preparing','ready',
                                     'delivered','cancelled')),
  source           text NOT NULL DEFAULT 'staff'
                   CHECK (source IN ('staff','qr')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  started_at       timestamptz,
  ready_at         timestamptz,
  delivered_at     timestamptz,
  cancelled_at     timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id)
    REFERENCES products (tenant_id, id) ON DELETE SET NULL (product_id)
);
CREATE INDEX order_items_order_idx
  ON order_items (tenant_id, order_id, created_at);
-- Fila do KDS por praça.
CREATE INDEX order_items_kds_idx
  ON order_items (tenant_id, station, status, created_at);

CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id     uuid NOT NULL,
  method       text NOT NULL CHECK (method IN ('cash','pix','card','other')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX payments_order_idx ON payments (tenant_id, order_id, created_at);

CREATE TABLE cash_movements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_id   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('withdrawal','supply')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, session_id)
    REFERENCES cash_sessions (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX cash_movements_session_idx
  ON cash_movements (tenant_id, session_id, created_at);
