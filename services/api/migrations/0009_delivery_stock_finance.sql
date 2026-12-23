-- Olho Certo — fase 6: delivery (canais/clientes/entregadores/pedidos),
-- estoque/CMV (insumos/ficha técnica/movimentos) e financeiro
-- (lançamentos). Adaptadores de canal são SIMULADOS nesta fase: nenhum
-- iFood/99Food/WhatsApp real está conectado (webhook HMAC + simulador
-- exercitam o fluxo; ver README da API).
-- Toda tabela de negócio tem tenant_id; FKs compostas (tenant_id, id)
-- impedem referências cruzadas entre estabelecimentos. Dinheiro em
-- centavos inteiros. Quantidade de insumo em numeric(14,3) (ex.: 0.500
-- kg não existe aqui: a unidade é g/ml/un, então 500.000 = 500 g).
-- Custo de insumo em MILÉSIMOS de centavo por unidade
-- (cost_millicents_per_unit): farinha a R$ 3,00/kg = 300 centavos por
-- 1000 g = 0,3 centavo/g = 300 milésimos/g. Sem isso o custo por grama
-- arredondaria para 0 ou 1 centavo e o CMV ficaria grosseiro.

-- Canal de delivery por tenant (um por tipo). config é JSON SEM
-- segredo (a API valida com zod estrito e rejeita chave desconhecida);
-- segredo só via secret_ref (referência a cofre/env). O token público
-- do delivery próprio fica só como hash SHA-256 em public_token_hash
-- (o token em claro só aparece na geração/rotação).
CREATE TABLE delivery_channels (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type              text NOT NULL
                    CHECK (type IN ('ifood','99food','whatsapp','proprio')),
  enabled           boolean NOT NULL DEFAULT true,
  config            jsonb NOT NULL DEFAULT '{}'::jsonb
                    CHECK (jsonb_typeof(config) = 'object'),
  secret_ref        text
                    CHECK (secret_ref IS NULL
                           OR char_length(secret_ref) BETWEEN 1 AND 200),
  public_token_hash text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, type)
);
CREATE UNIQUE INDEX delivery_channels_public_token_hash_key
  ON delivery_channels (public_token_hash)
  WHERE public_token_hash IS NOT NULL;
CREATE INDEX delivery_channels_tenant_idx
  ON delivery_channels (tenant_id, type);

-- Cliente do delivery: telefone (só dígitos) único por tenant é a
-- chave de deduplicação (webhook/link público fazem upsert por ele).
-- Totais (nº de pedidos, gasto) são DERIVADOS dos delivery_orders na
-- leitura, não colunas — nunca divergem do histórico.
CREATE TABLE customers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone      text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  address    jsonb NOT NULL DEFAULT '{}'::jsonb
             CHECK (jsonb_typeof(address) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, phone)
);
CREATE INDEX customers_tenant_name_idx
  ON customers (tenant_id, lower(name));

CREATE TABLE couriers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  phone      text CHECK (phone IS NULL OR phone ~ '^[0-9]{8,15}$'),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX couriers_tenant_idx ON couriers (tenant_id, active, lower(name));

-- Pedido de delivery: nasce junto com uma comanda (orders type
-- 'delivery') que carrega itens/KDS/fechamento. Aqui fica o estado do
-- canal (máquina received->accepted->preparing->ready->dispatched->
-- delivered, cancelled de received/accepted/preparing) e o snapshot do
-- endereço. Idempotência do webhook: unique (tenant, canal, external).
-- A taxa de entrega também entra como item avulso "Taxa de entrega" na
-- comanda (station 'none'), para o total/fechamento/financeiro baterem
-- sem coluna paralela; delivery_fee_cents aqui é o snapshot p/ relatório.
-- channel_fee_percent é snapshot da comissão do canal na criação
-- (mudar a config depois não reescreve o passado).
CREATE TABLE delivery_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id            uuid NOT NULL,
  channel_id          uuid NOT NULL,
  channel_type        text NOT NULL
                      CHECK (channel_type IN
                        ('ifood','99food','whatsapp','proprio')),
  external_id         text CHECK (external_id IS NULL
                                  OR char_length(external_id)
                                     BETWEEN 1 AND 200),
  customer_id         uuid,
  fulfillment         text NOT NULL DEFAULT 'delivery'
                      CHECK (fulfillment IN ('delivery','pickup')),
  address             jsonb NOT NULL DEFAULT '{}'::jsonb
                      CHECK (jsonb_typeof(address) = 'object'),
  neighborhood        text CHECK (neighborhood IS NULL
                                  OR char_length(neighborhood) <= 120),
  delivery_fee_cents  integer NOT NULL DEFAULT 0
                      CHECK (delivery_fee_cents >= 0),
  channel_fee_percent numeric(5,2) NOT NULL DEFAULT 0
                      CHECK (channel_fee_percent BETWEEN 0 AND 100),
  -- online = pago no canal/app (ao entregar, a comanda fecha sozinha);
  -- on_delivery = pagar na entrega/retirada (caixa fecha na mão).
  payment_channel     text NOT NULL DEFAULT 'on_delivery'
                      CHECK (payment_channel IN ('online','on_delivery')),
  payment_method      text CHECK (payment_method IS NULL OR payment_method
                                  IN ('cash','pix','card','other')),
  status              text NOT NULL DEFAULT 'received'
                      CHECK (status IN ('received','accepted','preparing',
                                        'ready','dispatched','delivered',
                                        'cancelled')),
  courier_id          uuid,
  estimated_minutes   integer CHECK (estimated_minutes IS NULL
                                     OR estimated_minutes BETWEEN 1 AND 1440),
  -- Código curto de referência (ex.: OC-7K2P9Q) e hash do token de
  -- acompanhamento público (token em claro só na criação do pedido).
  code                text NOT NULL CHECK (char_length(code) BETWEEN 4 AND 20),
  tracking_token_hash text,
  sandbox             boolean NOT NULL DEFAULT false,
  note                text NOT NULL DEFAULT ''
                      CHECK (char_length(note) <= 500),
  cancel_reason       text CHECK (cancel_reason IS NULL
                                  OR char_length(cancel_reason) <= 500),
  received_at         timestamptz NOT NULL DEFAULT now(),
  accepted_at         timestamptz,
  preparing_at        timestamptz,
  ready_at            timestamptz,
  dispatched_at       timestamptz,
  delivered_at        timestamptz,
  cancelled_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, channel_id)
    REFERENCES delivery_channels (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, customer_id)
    REFERENCES customers (tenant_id, id) ON DELETE SET NULL (customer_id),
  FOREIGN KEY (tenant_id, courier_id)
    REFERENCES couriers (tenant_id, id) ON DELETE SET NULL (courier_id),
  CHECK ((status = 'delivered') = (delivered_at IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CHECK (fulfillment = 'delivery' OR delivery_fee_cents = 0)
);
CREATE UNIQUE INDEX delivery_orders_external_key
  ON delivery_orders (tenant_id, channel_id, external_id)
  WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX delivery_orders_tracking_token_hash_key
  ON delivery_orders (tracking_token_hash)
  WHERE tracking_token_hash IS NOT NULL;
CREATE INDEX delivery_orders_tenant_status_idx
  ON delivery_orders (tenant_id, status, received_at DESC);
-- Uma comanda tem no máximo um pedido de delivery.
CREATE UNIQUE INDEX delivery_orders_tenant_order_idx
  ON delivery_orders (tenant_id, order_id);

-- Item lançado por delivery (webhook/link público/simulador).
ALTER TABLE order_items DROP CONSTRAINT order_items_source_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_source_check
  CHECK (source IN ('staff','qr','delivery'));

-- Insumo: estoque atual pode ficar NEGATIVO (decisão documentada: a
-- venda nunca trava por estoque; o alerta estoque_baixo avisa e a
-- entrada seguinte regulariza). Custo médio ponderado em milésimos de
-- centavo por unidade, recalculado a cada entrada de mercadoria.
CREATE TABLE ingredients (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 uuid NOT NULL
                            REFERENCES tenants(id) ON DELETE CASCADE,
  name                      text NOT NULL
                            CHECK (char_length(name) BETWEEN 1 AND 120),
  unit                      text NOT NULL CHECK (unit IN ('g','ml','un')),
  cost_millicents_per_unit  bigint NOT NULL DEFAULT 0
                            CHECK (cost_millicents_per_unit >= 0),
  stock_quantity            numeric(14,3) NOT NULL DEFAULT 0,
  min_stock_quantity        numeric(14,3) NOT NULL DEFAULT 0
                            CHECK (min_stock_quantity >= 0),
  active                    boolean NOT NULL DEFAULT true,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX ingredients_tenant_name_key
  ON ingredients (tenant_id, lower(name));
CREATE INDEX ingredients_tenant_idx ON ingredients (tenant_id, active);

-- Ficha técnica: quanto de cada insumo um produto consome por unidade
-- vendida (na unidade do insumo, ex.: 180 g de massa).
CREATE TABLE recipe_items (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id    uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  quantity      numeric(14,3) NOT NULL CHECK (quantity > 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, product_id, ingredient_id),
  FOREIGN KEY (tenant_id, product_id)
    REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, ingredient_id)
    REFERENCES ingredients (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX recipe_items_ingredient_idx
  ON recipe_items (tenant_id, ingredient_id);

-- Movimento de estoque. quantity: positiva em entrada/saida/perda;
-- em ajuste é o delta com sinal (pode ser negativa, nunca zero).
-- unit_cost_millicents é o snapshot do custo médio no movimento;
-- total_cost_cents = round(|quantity| * unit_cost / 1000) com o sinal
-- do ajuste. CMV do período = soma de total_cost_cents das 'saida'
-- (baixa automática ao fechar a comanda, ligada em order_id).
CREATE TABLE stock_movements (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL
                        REFERENCES tenants(id) ON DELETE CASCADE,
  ingredient_id         uuid NOT NULL,
  type                  text NOT NULL
                        CHECK (type IN ('entrada','saida','ajuste','perda')),
  quantity              numeric(14,3) NOT NULL CHECK (quantity <> 0),
  unit_cost_millicents  bigint NOT NULL DEFAULT 0
                        CHECK (unit_cost_millicents >= 0),
  total_cost_cents      integer NOT NULL DEFAULT 0,
  reason                text NOT NULL DEFAULT ''
                        CHECK (char_length(reason) <= 500),
  order_id              uuid,
  created_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, ingredient_id)
    REFERENCES ingredients (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE SET NULL (order_id),
  CHECK (type = 'ajuste' OR quantity > 0)
);
CREATE INDEX stock_movements_tenant_idx
  ON stock_movements (tenant_id, created_at DESC);
CREATE INDEX stock_movements_ingredient_idx
  ON stock_movements (tenant_id, ingredient_id, created_at DESC);
CREATE INDEX stock_movements_order_idx
  ON stock_movements (tenant_id, order_id) WHERE order_id IS NOT NULL;

-- Lançamento financeiro manual (contas a pagar/receber, outras
-- receitas/despesas). A receita de VENDA não é duplicada aqui: DRE e
-- fluxo derivam das comandas fechadas. Lançamentos com origin
-- 'venda'/'canal' são informativos/conciliação e ficam FORA das somas
-- de DRE/fluxo para não contar duas vezes (ver README da API).
CREATE TABLE financial_entries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type           text NOT NULL CHECK (type IN ('receita','despesa')),
  category       text NOT NULL CHECK (char_length(category) BETWEEN 1 AND 80),
  description    text NOT NULL DEFAULT ''
                 CHECK (char_length(description) <= 500),
  amount_cents   integer NOT NULL CHECK (amount_cents > 0),
  due_date       date NOT NULL,
  paid_at        date,
  payment_method text CHECK (payment_method IS NULL OR payment_method
                             IN ('cash','pix','card','other')),
  origin         text NOT NULL DEFAULT 'manual'
                 CHECK (origin IN ('manual','venda','canal')),
  order_id       uuid,
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE SET NULL (order_id)
);
CREATE INDEX financial_entries_tenant_due_idx
  ON financial_entries (tenant_id, due_date, type);
CREATE INDEX financial_entries_tenant_paid_idx
  ON financial_entries (tenant_id, paid_at) WHERE paid_at IS NOT NULL;

-- Alerta estoque_baixo na central existente: novo tipo + alvo insumo.
-- Dedupe passa a ser tipo+mesa/câmera/insumo (um aberto por alvo).
ALTER TABLE alert_rules DROP CONSTRAINT alert_rules_type_check;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_type_check
  CHECK (type IN ('mesa_vaga','esperando_atendimento',
                  'esperando_pedido','mesa_ociosa',
                  'conta_pedida_sem_pagamento','camera_offline',
                  'salao_cheio','estoque_baixo'));
ALTER TABLE alerts DROP CONSTRAINT alerts_type_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_type_check
  CHECK (type IN ('mesa_vaga','esperando_atendimento',
                  'esperando_pedido','mesa_ociosa',
                  'conta_pedida_sem_pagamento','camera_offline',
                  'salao_cheio','estoque_baixo'));
ALTER TABLE alerts ADD COLUMN ingredient_id uuid;
ALTER TABLE alerts ADD CONSTRAINT alerts_ingredient_fk
  FOREIGN KEY (tenant_id, ingredient_id)
  REFERENCES ingredients (tenant_id, id)
  ON DELETE SET NULL (ingredient_id);
DROP INDEX alerts_one_open_per_target;
CREATE UNIQUE INDEX alerts_one_open_per_target
  ON alerts (
    tenant_id, type,
    COALESCE(table_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(camera_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(ingredient_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status IN ('active','acknowledged');
