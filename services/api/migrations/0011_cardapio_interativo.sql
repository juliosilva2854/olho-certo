-- Olho Certo — cardápio interativo configurável: coletivo x individual.
--
-- Desenho (ver docs/cardapio-interativo.md):
-- * tenant_settings.menu_mode escolhe o modo da casa
--   ('collective' | 'individual' | 'both'); dining_tables.menu_mode é
--   override opcional por mesa (NULL = herda o tenant).
-- * A comanda "raiz" da mesa continua sendo a única comanda aberta sem
--   pai por mesa (sessão da mesa). No modo individual, cada pessoa tem
--   uma comanda-filha (orders.parent_order_id -> raiz, mesma mesa),
--   fechável/pagável separadamente; a raiz sem itens fecha sozinha
--   (total zero) quando a última filha fecha/cancela.
-- * order_participants guarda quem entrou pelo QR (nome/apelido, modo
--   escolhido e hash SHA-256 do token do participante — nunca o token
--   em claro). No coletivo, order_id = raiz; no individual, order_id =
--   comanda-filha da pessoa. Itens guardam author_name (snapshot de
--   quem pediu) + author_participant_id p/ a mesa/KDS identificarem.
-- * products.image_url: foto do produto no cardápio (URL http(s)).
-- FKs compostas (tenant_id, id) como no restante do projeto.

ALTER TABLE tenant_settings
  ADD COLUMN menu_mode text NOT NULL DEFAULT 'collective'
  CHECK (menu_mode IN ('collective','individual','both'));

ALTER TABLE dining_tables
  ADD COLUMN menu_mode text
  CHECK (menu_mode IS NULL
         OR menu_mode IN ('collective','individual','both'));

ALTER TABLE products
  ADD COLUMN image_url text
  CHECK (image_url IS NULL OR
         (char_length(image_url) <= 500 AND
          (image_url LIKE 'http://%' OR image_url LIKE 'https://%')));

ALTER TABLE orders
  ADD COLUMN parent_order_id uuid,
  ADD COLUMN participant_name text
    CHECK (participant_name IS NULL
           OR char_length(participant_name) BETWEEN 1 AND 60);
ALTER TABLE orders
  ADD CONSTRAINT orders_parent_order_fk
  FOREIGN KEY (tenant_id, parent_order_id)
    REFERENCES orders (tenant_id, id) ON DELETE SET NULL (parent_order_id),
  ADD CONSTRAINT orders_parent_not_self
  CHECK (parent_order_id IS NULL OR parent_order_id <> id),
  -- Comanda-filha é sempre de mesa (a mesa da sessão).
  ADD CONSTRAINT orders_participant_is_table
  CHECK (parent_order_id IS NULL
         OR (type = 'table' AND table_id IS NOT NULL));

-- Uma comanda aberta RAIZ por mesa (sessão); filhas individuais abertas
-- coexistem. Substitui o índice da 0004.
DROP INDEX orders_one_open_per_table;
CREATE UNIQUE INDEX orders_one_open_root_per_table
  ON orders (tenant_id, table_id)
  WHERE status = 'open' AND table_id IS NOT NULL
    AND parent_order_id IS NULL;
CREATE INDEX orders_parent_idx
  ON orders (tenant_id, parent_order_id)
  WHERE parent_order_id IS NOT NULL;

CREATE TABLE order_participants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  table_id      uuid NOT NULL,
  -- Sessão da mesa (comanda raiz) à qual a pessoa entrou.
  root_order_id uuid NOT NULL,
  -- Comanda onde os pedidos da pessoa caem: raiz (coletivo) ou
  -- comanda-filha própria (individual).
  order_id      uuid NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('collective','individual')),
  -- Nome/apelido; obrigatório no individual (API), opcional no coletivo.
  name          text CHECK (name IS NULL
                            OR char_length(name) BETWEEN 1 AND 60),
  -- Só o hash SHA-256 do token opaco do participante.
  token_hash    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id)
    REFERENCES dining_tables (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, root_order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE,
  CHECK ((mode = 'individual') = (order_id <> root_order_id)),
  CHECK (mode = 'collective' OR name IS NOT NULL)
);
CREATE UNIQUE INDEX order_participants_token_hash_key
  ON order_participants (token_hash);
CREATE INDEX order_participants_root_idx
  ON order_participants (tenant_id, root_order_id, created_at);
CREATE INDEX order_participants_table_idx
  ON order_participants (tenant_id, table_id, created_at);

ALTER TABLE order_items
  ADD COLUMN author_name text
    CHECK (author_name IS NULL
           OR char_length(author_name) BETWEEN 1 AND 60),
  ADD COLUMN author_participant_id uuid;
ALTER TABLE order_items
  ADD CONSTRAINT order_items_author_participant_fk
  FOREIGN KEY (tenant_id, author_participant_id)
    REFERENCES order_participants (tenant_id, id)
    ON DELETE SET NULL (author_participant_id);
