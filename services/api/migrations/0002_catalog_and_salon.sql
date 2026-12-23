-- Olho Certo — base da fase 2: catálogo e salão.
-- Toda tabela de negócio tem tenant_id; FKs compostas (tenant_id, id)
-- impedem referências cruzadas entre estabelecimentos.

CREATE TABLE categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  sort_order integer NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);
CREATE INDEX categories_tenant_idx ON categories (tenant_id, sort_order);

CREATE TABLE products (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category_id  uuid,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description  text NOT NULL DEFAULT '',
  price_cents  integer NOT NULL CHECK (price_cents >= 0),
  station      text NOT NULL DEFAULT 'kitchen'
               CHECK (station IN ('kitchen','bar','counter','none')),
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, category_id)
    REFERENCES categories (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX products_tenant_idx ON products (tenant_id, active);
CREATE INDEX products_tenant_category_idx ON products (tenant_id, category_id);

CREATE TABLE dining_areas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);
CREATE INDEX dining_areas_tenant_idx ON dining_areas (tenant_id, sort_order);

CREATE TABLE dining_tables (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  area_id    uuid,
  label      text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  seats      integer NOT NULL DEFAULT 4 CHECK (seats BETWEEN 1 AND 50),
  shape      text NOT NULL DEFAULT 'square'
             CHECK (shape IN ('square','round','rectangle','counter')),
  pos_x      double precision NOT NULL DEFAULT 0,
  pos_y      double precision NOT NULL DEFAULT 0,
  status     text NOT NULL DEFAULT 'free'
             CHECK (status IN ('free','occupied','waiting_service',
                               'waiting_order','bill_requested','reserved','cleaning')),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, label),
  FOREIGN KEY (tenant_id, area_id)
    REFERENCES dining_areas (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX dining_tables_tenant_idx ON dining_tables (tenant_id, status);
CREATE INDEX dining_tables_tenant_area_idx ON dining_tables (tenant_id, area_id);
