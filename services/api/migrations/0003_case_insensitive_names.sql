-- Olho Certo — fase 2 (complemento): unicidade case-insensitive.
-- As UNIQUE (tenant_id, name/label) da 0002 são case-sensitive, então
-- "Bebidas" e "bebidas" coexistiriam no mesmo estabelecimento. Estes
-- índices únicos sobre lower(...) fecham a brecha no banco (a API também
-- compara em lower na memória). As constraints originais ficam: são
-- redundantes, mas removê-las não traz ganho.

CREATE UNIQUE INDEX categories_tenant_name_lower_key
  ON categories (tenant_id, lower(name));
CREATE UNIQUE INDEX dining_areas_tenant_name_lower_key
  ON dining_areas (tenant_id, lower(name));
CREATE UNIQUE INDEX dining_tables_tenant_label_lower_key
  ON dining_tables (tenant_id, lower(label));
