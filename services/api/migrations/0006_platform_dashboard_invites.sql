-- Olho Certo — fase 5 (plataforma): admin da plataforma, status/plano
-- do tenant, convites de membro por link e recuperação de senha.
-- Tokens (convite/reset) guardados só como hash SHA-256, como refresh
-- token e token QR. Tenant suspenso preserva todos os dados: a API
-- bloqueia as rotas /tenants/:id/* com 403 TENANT_SUSPENDED.

-- Papel na PLATAFORMA (não confundir com papel no tenant/membership):
-- 'admin' enxerga /admin/*; bootstrap só via PLATFORM_ADMIN_EMAILS
-- (aplicada no cadastro e no login), sem endpoint público de promoção.
ALTER TABLE users
  ADD COLUMN platform_role text NOT NULL DEFAULT 'none'
    CHECK (platform_role IN ('none','admin'));

-- Ciclo de vida comercial do estabelecimento. trial_ends_at é só
-- informativo nesta fase (admin define via PATCH /admin/tenants/:id);
-- não há suspensão automática por trial vencido nem limite por plano.
ALTER TABLE tenants
  ADD COLUMN status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','suspended')),
  ADD COLUMN plan text NOT NULL DEFAULT 'trial'
    CHECK (plan IN ('trial','basico','pro')),
  ADD COLUMN trial_ends_at timestamptz;
CREATE INDEX tenants_status_plan_idx ON tenants (status, plan);

-- Convite de membro por link: o token em claro só aparece na resposta
-- da criação; aqui fica o hash. Expira em 7 dias (regra da API).
-- UNIQUE (tenant_id, id) segue o padrão de FK composta das demais
-- tabelas de negócio.
CREATE TABLE member_invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email       text NOT NULL
              CHECK (email = lower(email) AND position('@' in email) > 1),
  role        text NOT NULL
              CHECK (role IN ('owner','manager','cashier','waiter','kitchen')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  revoked_at  timestamptz,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (used_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX member_invites_tenant_idx
  ON member_invites (tenant_id, created_at DESC)
  WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX member_invites_tenant_email_idx
  ON member_invites (tenant_id, email);

-- Recuperação de senha: token opaco (hash), validade de 1h (regra da
-- API), uso único. Ao resetar, a API revoga todos os refresh tokens.
CREATE TABLE password_resets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx
  ON password_resets (user_id, created_at DESC);

-- Dashboard/admin agregam comandas fechadas por período.
CREATE INDEX orders_tenant_closed_idx
  ON orders (tenant_id, closed_at DESC) WHERE status = 'closed';
CREATE INDEX orders_closed_idx
  ON orders (closed_at DESC) WHERE status = 'closed';
CREATE INDEX order_items_tenant_ready_idx
  ON order_items (tenant_id, ready_at DESC) WHERE ready_at IS NOT NULL;
