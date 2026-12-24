-- Olho Certo — relatórios do dono + pacote do contador (item 5).
--
-- order_adjustments: registro de cancelamento de item/comanda e de
-- desconto manual, com motivo (lista fechada + texto livre), valor
-- e autor/papel do momento (snapshot: o papel pode mudar depois).
-- É a fonte dos relatórios de cancelamentos/descontos e do
-- desempenho por atendente. Desconto manual grava sempre que > 0
-- (reason_code/text podem ser NULL abaixo do limite configurado);
-- cancelamento exige motivo na rota. Cupom/pontos NÃO entram aqui
-- (têm coupon_redemptions/loyalty_movements próprios).
-- author_user_id NULL = registro sem autor (não deve acontecer nas
-- rotas da equipe; a coluna aceita p/ não travar o fluxo).
--
-- tenant_settings ganha o limite do desconto manual que exige
-- motivo: percentual do subtotal (default 10; 100 = nunca pelo %)
-- e/ou valor em centavos (NULL = sem limite em R$).
--
-- FKs compostas (tenant_id, id) impedem referência cruzada, como
-- nas demais tabelas. item_id usa ON DELETE SET NULL só na coluna
-- (o ajuste sobrevive se o item sumir — na prática item não some).

CREATE TABLE order_adjustments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id       uuid NOT NULL,
  item_id        uuid,
  kind           text NOT NULL
                 CHECK (kind IN ('item_cancel','order_cancel',
                                 'manual_discount')),
  reason_code    text
                 CHECK (reason_code IS NULL OR reason_code IN (
                   'erro_lancamento','cliente_desistiu',
                   'produto_indisponivel','qualidade','demora',
                   'cortesia','fidelizacao','erro_preco','outro')),
  reason_text    text CHECK (reason_text IS NULL
                             OR char_length(reason_text) BETWEEN 1 AND 500),
  amount_cents   integer NOT NULL CHECK (amount_cents >= 0),
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  author_role    text
                 CHECK (author_role IS NULL OR author_role IN (
                   'owner','manager','cashier','waiter','kitchen')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, item_id)
    REFERENCES order_items (tenant_id, id)
    ON DELETE SET NULL (item_id),
  -- Item só faz sentido no cancelamento de item.
  CHECK ((kind = 'item_cancel') = (item_id IS NOT NULL)
         OR kind = 'item_cancel')
);
CREATE INDEX order_adjustments_tenant_created_idx
  ON order_adjustments (tenant_id, created_at);
CREATE INDEX order_adjustments_order_idx
  ON order_adjustments (tenant_id, order_id);
CREATE INDEX order_adjustments_author_idx
  ON order_adjustments (tenant_id, author_user_id, created_at)
  WHERE author_user_id IS NOT NULL;

ALTER TABLE tenant_settings
  ADD COLUMN discount_reason_threshold_percent numeric NOT NULL
    DEFAULT 10
    CHECK (discount_reason_threshold_percent BETWEEN 0 AND 100),
  ADD COLUMN discount_reason_threshold_cents integer
    CHECK (discount_reason_threshold_cents IS NULL
           OR discount_reason_threshold_cents >= 0);

-- Índices p/ os relatórios por período (cancelamento). O de
-- fechamento (orders_tenant_closed_idx) já existe desde a 0006 —
-- recriá-lo aqui quebrava a migration com 42P07 no banco real.
CREATE INDEX orders_tenant_cancelled_idx
  ON orders (tenant_id, cancelled_at) WHERE status = 'cancelled';
CREATE INDEX order_items_cancelled_idx
  ON order_items (tenant_id, cancelled_at)
  WHERE status = 'cancelled';
