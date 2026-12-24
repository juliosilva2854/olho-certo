-- Olho Certo — adicionais, opções e combos (item 2).
--
-- Grupos de modificadores valem p/ produtos e/ou categorias (união
-- no lançamento). Opção tem preço próprio (adicional precificado) e
-- ficha técnica opcional (option_recipe_items) p/ baixa de estoque.
-- Combo é um produto (kind='combo') com preço fechado, componentes
-- fixos e slots de escolha ("escolha a bebida", min/max). Pizza é
-- produto kind='pizza': meio a meio com dois sabores, preço pela
-- regra do produto (pizza_pricing_mode) ou da casa
-- (tenant_settings.pizza_pricing_mode): 'highest' = maior sabor,
-- 'average' = média dos dois.
--
-- No item da comanda ficam os SNAPSHOTS: order_item_modifiers
-- (grupo/opção/preço/qtd) e order_item_components (componente do
-- combo / metade da pizza, com observação por metade). Mudar o
-- catálogo depois não altera comanda lançada. unit_price_cents do
-- item é o preço final por unidade (base + adicionais/extras);
-- base_price_cents guarda a base (produto/combo/pizza).
--
-- FKs compostas (tenant_id, id) impedem referência cruzada entre
-- estabelecimentos, como no restante do schema.

ALTER TABLE products
  ADD COLUMN kind text NOT NULL DEFAULT 'standard'
    CHECK (kind IN ('standard', 'combo', 'pizza')),
  ADD COLUMN pizza_pricing_mode text
    CHECK (pizza_pricing_mode IS NULL
           OR pizza_pricing_mode IN ('highest', 'average'));

ALTER TABLE tenant_settings
  ADD COLUMN pizza_pricing_mode text NOT NULL DEFAULT 'highest'
    CHECK (pizza_pricing_mode IN ('highest', 'average'));

ALTER TABLE order_items
  ADD COLUMN base_price_cents integer
    CHECK (base_price_cents IS NULL OR base_price_cents >= 0);
UPDATE order_items SET base_price_cents = unit_price_cents
  WHERE base_price_cents IS NULL;
ALTER TABLE order_items
  ALTER COLUMN base_price_cents SET NOT NULL,
  ALTER COLUMN base_price_cents SET DEFAULT 0;

CREATE TABLE modifier_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  required    boolean NOT NULL DEFAULT false,
  min_select  integer NOT NULL DEFAULT 0 CHECK (min_select BETWEEN 0 AND 99),
  max_select  integer CHECK (max_select IS NULL
                             OR max_select BETWEEN 1 AND 99),
  sort_order  integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (max_select IS NULL OR max_select >= min_select),
  CHECK (NOT required OR min_select >= 1)
);
CREATE INDEX modifier_groups_tenant_idx
  ON modifier_groups (tenant_id, sort_order);

CREATE TABLE modifier_options (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id    uuid NOT NULL,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  sort_order  integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, group_id)
    REFERENCES modifier_groups (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX modifier_options_group_idx
  ON modifier_options (tenant_id, group_id, sort_order);

CREATE TABLE modifier_group_products (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id   uuid NOT NULL,
  product_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, group_id, product_id),
  FOREIGN KEY (tenant_id, group_id)
    REFERENCES modifier_groups (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id)
    REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX modifier_group_products_product_idx
  ON modifier_group_products (tenant_id, product_id);

CREATE TABLE modifier_group_categories (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  group_id    uuid NOT NULL,
  category_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, group_id, category_id),
  FOREIGN KEY (tenant_id, group_id)
    REFERENCES modifier_groups (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, category_id)
    REFERENCES categories (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX modifier_group_categories_category_idx
  ON modifier_group_categories (tenant_id, category_id);

-- Componente fixo do combo.
CREATE TABLE combo_components (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  combo_product_id     uuid NOT NULL,
  component_product_id uuid NOT NULL,
  quantity             integer NOT NULL DEFAULT 1
                       CHECK (quantity BETWEEN 1 AND 99),
  sort_order           integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, combo_product_id)
    REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, component_product_id)
    REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  CHECK (combo_product_id <> component_product_id)
);
CREATE INDEX combo_components_combo_idx
  ON combo_components (tenant_id, combo_product_id, sort_order);

-- Slot de escolha do combo ("Escolha a bebida", min/max).
CREATE TABLE combo_slots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  combo_product_id uuid NOT NULL,
  name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  required         boolean NOT NULL DEFAULT true,
  min_select       integer NOT NULL DEFAULT 1
                   CHECK (min_select BETWEEN 0 AND 99),
  max_select       integer CHECK (max_select IS NULL
                                  OR max_select BETWEEN 1 AND 99),
  sort_order       integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, combo_product_id)
    REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  CHECK (max_select IS NULL OR max_select >= min_select),
  CHECK (NOT required OR min_select >= 1)
);
CREATE INDEX combo_slots_combo_idx
  ON combo_slots (tenant_id, combo_product_id, sort_order);

CREATE TABLE combo_slot_options (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  slot_id              uuid NOT NULL,
  component_product_id uuid NOT NULL,
  quantity             integer NOT NULL DEFAULT 1
                       CHECK (quantity BETWEEN 1 AND 99),
  extra_price_cents    integer NOT NULL DEFAULT 0
                       CHECK (extra_price_cents >= 0),
  sort_order           integer NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, slot_id)
    REFERENCES combo_slots (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, component_product_id)
    REFERENCES products (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX combo_slot_options_slot_idx
  ON combo_slot_options (tenant_id, slot_id, sort_order);

-- Ficha técnica da opção (insumo baixado por escolha no fechamento).
CREATE TABLE option_recipe_items (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  option_id     uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  quantity      numeric(14,3) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (tenant_id, option_id, ingredient_id),
  FOREIGN KEY (tenant_id, option_id)
    REFERENCES modifier_options (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, ingredient_id)
    REFERENCES ingredients (tenant_id, id) ON DELETE RESTRICT
);

-- Snapshot dos adicionais escolhidos no item da comanda.
CREATE TABLE order_item_modifiers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_item_id uuid NOT NULL,
  option_id   uuid,
  group_id    uuid,
  group_name  text NOT NULL CHECK (char_length(group_name) BETWEEN 1 AND 80),
  option_name text NOT NULL CHECK (char_length(option_name) BETWEEN 1 AND 120),
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  quantity    integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_item_id)
    REFERENCES order_items (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, option_id)
    REFERENCES modifier_options (tenant_id, id) ON DELETE SET NULL (option_id),
  FOREIGN KEY (tenant_id, group_id)
    REFERENCES modifier_groups (tenant_id, id) ON DELETE SET NULL (group_id)
);
CREATE INDEX order_item_modifiers_item_idx
  ON order_item_modifiers (tenant_id, order_item_id);

-- Snapshot de componente do combo / metade da pizza no item.
CREATE TABLE order_item_components (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_item_id     uuid NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('combo', 'pizza_half')),
  slot_id           uuid,
  slot_name         text CHECK (slot_name IS NULL
                                OR char_length(slot_name) BETWEEN 1 AND 80),
  product_id        uuid,
  product_name      text NOT NULL
                    CHECK (char_length(product_name) BETWEEN 1 AND 120),
  quantity          integer NOT NULL DEFAULT 1
                    CHECK (quantity BETWEEN 1 AND 99),
  unit_price_cents  integer NOT NULL DEFAULT 0
                    CHECK (unit_price_cents >= 0),
  extra_price_cents integer NOT NULL DEFAULT 0
                    CHECK (extra_price_cents >= 0),
  note              text NOT NULL DEFAULT ''
                    CHECK (char_length(note) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_item_id)
    REFERENCES order_items (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, slot_id)
    REFERENCES combo_slots (tenant_id, id) ON DELETE SET NULL (slot_id),
  FOREIGN KEY (tenant_id, product_id)
    REFERENCES products (tenant_id, id) ON DELETE SET NULL (product_id)
);
CREATE INDEX order_item_components_item_idx
  ON order_item_components (tenant_id, order_item_id);
