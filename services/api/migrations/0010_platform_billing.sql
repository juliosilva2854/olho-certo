-- Olho Certo — painel do vendedor (admin da plataforma completo):
-- planos com limites/recursos, assinaturas, faturas da assinatura
-- (cobrança SIMULADA nesta fase), auditoria da plataforma e notas
-- internas do cliente. tenants.plan/trial_ends_at/status seguem como
-- espelho denormalizado (compatibilidade): a fonte da verdade
-- comercial é subscriptions + plans; status continua sendo a trava
-- de acesso (suspenso => 403 TENANT_SUSPENDED nas rotas do tenant).

-- O plano deixa de ser enum fechado: slug de um plano cadastrado em
-- plans (trial/basico/pro continuam existindo via seed abaixo).
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_plan_check;
ALTER TABLE tenants
  ADD CONSTRAINT tenants_plan_slug_check
  CHECK (plan ~ '^[a-z0-9][a-z0-9-]{1,62}$');

CREATE TABLE plans (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  slug                    text NOT NULL UNIQUE
                          CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  -- Preço mensal em centavos (integer, teto igual ao resto do sistema).
  price_cents             integer NOT NULL DEFAULT 0
                          CHECK (price_cents BETWEEN 0 AND 2147483647),
  -- Limites: NULL = ilimitado; 0 = nenhum (ex.: câmeras no básico).
  max_tables              integer CHECK (max_tables IS NULL OR max_tables >= 0),
  max_users               integer CHECK (max_users IS NULL OR max_users >= 0),
  max_tenants_per_owner   integer
                          CHECK (max_tenants_per_owner IS NULL
                                 OR max_tenants_per_owner >= 0),
  max_cameras             integer CHECK (max_cameras IS NULL OR max_cameras >= 0),
  -- Recursos ligados/desligados por plano.
  feature_delivery        boolean NOT NULL DEFAULT false,
  feature_cameras         boolean NOT NULL DEFAULT false,
  feature_estoque         boolean NOT NULL DEFAULT false,
  feature_financeiro      boolean NOT NULL DEFAULT false,
  feature_qr              boolean NOT NULL DEFAULT true,
  -- Dias de graça após o vencimento antes de suspender o tenant.
  grace_days              integer NOT NULL DEFAULT 7
                          CHECK (grace_days BETWEEN 0 AND 60),
  active                  boolean NOT NULL DEFAULT true,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Seed coerente com o plano informal anterior. Trial libera tudo
-- (avaliar o produto inteiro) com limites generosos; básico é o
-- salão enxuto; pro é ilimitado. Preços são valores iniciais
-- editáveis no painel (não são compromisso comercial).
INSERT INTO plans
  (name, slug, price_cents, max_tables, max_users,
   max_tenants_per_owner, max_cameras, feature_delivery,
   feature_cameras, feature_estoque, feature_financeiro, feature_qr,
   grace_days)
VALUES
  ('Trial',  'trial',  0,     50,   20,   3,    4,
   true,  true,  true,  true,  true,  7),
  ('Básico', 'basico', 9990,  20,   8,    1,    0,
   false, false, true,  true,  true,  7),
  ('Pro',    'pro',    19990, NULL, NULL, NULL, NULL,
   true,  true,  true,  true,  true,  7)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE subscriptions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id           uuid NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  status            text NOT NULL DEFAULT 'trial'
                    CHECK (status IN ('trial','ativa','inadimplente',
                                      'cancelada','suspensa')),
  billing_cycle     text NOT NULL DEFAULT 'mensal'
                    CHECK (billing_cycle IN ('mensal')),
  payment_method    text CHECK (payment_method IS NULL OR payment_method
                                IN ('pix','cartao','boleto')),
  trial_ends_at     timestamptz,
  next_billing_at   timestamptz,
  current_period_start timestamptz,
  current_period_end   timestamptz,
  -- Snapshot da graça do plano na contratação (editar o plano não
  -- muda a régua de quem já assinou sem uma troca de plano).
  grace_days        integer NOT NULL DEFAULT 7
                    CHECK (grace_days BETWEEN 0 AND 60),
  started_at        timestamptz NOT NULL DEFAULT now(),
  cancelled_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'cancelada') = (cancelled_at IS NOT NULL))
);
-- Uma assinatura corrente por tenant; canceladas ficam p/ histórico/churn.
CREATE UNIQUE INDEX subscriptions_one_current_idx
  ON subscriptions (tenant_id) WHERE status <> 'cancelada';
CREATE INDEX subscriptions_tenant_idx
  ON subscriptions (tenant_id, created_at DESC);
CREATE INDEX subscriptions_status_idx ON subscriptions (status);

CREATE TABLE subscription_invoices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES subscriptions(id)
                  ON DELETE CASCADE,
  amount_cents    integer NOT NULL
                  CHECK (amount_cents BETWEEN 1 AND 2147483647),
  status          text NOT NULL DEFAULT 'aberta'
                  CHECK (status IN ('aberta','paga','vencida','cancelada')),
  method          text NOT NULL DEFAULT 'pix'
                  CHECK (method IN ('pix','cartao','boleto')),
  -- Provedor da cobrança: 'simulated' nesta fase (sandbox). Gateway
  -- real (Asaas/Stripe/Pagar.me) entra com o próprio nome aqui.
  provider        text NOT NULL DEFAULT 'simulated'
                  CHECK (char_length(provider) BETWEEN 1 AND 40),
  external_id     text CHECK (external_id IS NULL
                              OR char_length(external_id) BETWEEN 1 AND 200),
  description     text NOT NULL DEFAULT ''
                  CHECK (char_length(description) <= 300),
  -- Instruções de pagamento do adaptador (pix copia-e-cola, linha
  -- digitável, link) — sempre marcadas como simuladas no conteúdo.
  payment_instructions text CHECK (payment_instructions IS NULL
                                   OR char_length(payment_instructions) <= 1000),
  due_at          timestamptz NOT NULL,
  paid_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'paga') = (paid_at IS NOT NULL))
);
CREATE UNIQUE INDEX subscription_invoices_external_idx
  ON subscription_invoices (provider, external_id)
  WHERE external_id IS NOT NULL;
CREATE INDEX subscription_invoices_tenant_idx
  ON subscription_invoices (tenant_id, created_at DESC);
CREATE INDEX subscription_invoices_status_due_idx
  ON subscription_invoices (status, due_at);

-- Idempotência do webhook de cobrança: um evento do provedor só é
-- processado uma vez, mesmo se o gateway reenviar.
CREATE TABLE billing_webhook_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider    text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 40),
  event_id    text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 200),
  external_id text CHECK (external_id IS NULL
                          OR char_length(external_id) <= 200),
  processed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);

-- Auditoria da PLATAFORMA (ações do vendedor + régua automática).
-- Separada do audit_log do tenant: ator pode ser null (régua/webhook).
CREATE TABLE platform_audit_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 80),
  tenant_id   uuid REFERENCES tenants(id) ON DELETE SET NULL,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_created_idx
  ON platform_audit_log (created_at DESC);
CREATE INDEX platform_audit_tenant_idx
  ON platform_audit_log (tenant_id, created_at DESC);
CREATE INDEX platform_audit_action_idx
  ON platform_audit_log (action, created_at DESC);

-- Notas internas do cliente (só a plataforma vê; nunca vão p/ o tenant).
CREATE TABLE tenant_notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  author_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenant_notes_tenant_idx
  ON tenant_notes (tenant_id, created_at DESC);

-- Backfill: tenant existente ganha a assinatura do plano que já tinha,
-- sem quebrar quem já usa. Trial sem data ganha 14 dias a partir da
-- criação do tenant (se já passou, a régua trata como trial vencido:
-- inadimplente -> graça -> suspensão; o admin pode estender o trial
-- ou trocar o plano no painel antes de rodar a régua). Plano pago
-- entra como ativa com próxima cobrança em 30 dias (cortesia de
-- migração: ninguém é cobrado retroativamente). Tenant suspenso
-- entra como assinatura suspensa.
INSERT INTO subscriptions
  (tenant_id, plan_id, status, trial_ends_at, next_billing_at,
   current_period_start, grace_days, started_at)
SELECT
  t.id,
  p.id,
  CASE
    WHEN t.status = 'suspended' THEN 'suspensa'
    WHEN t.plan = 'trial' THEN 'trial'
    ELSE 'ativa'
  END,
  CASE WHEN t.plan = 'trial'
       THEN COALESCE(t.trial_ends_at, t.created_at + interval '14 days')
  END,
  CASE WHEN t.plan <> 'trial' THEN now() + interval '30 days' END,
  now(),
  p.grace_days,
  t.created_at
FROM tenants t
JOIN plans p ON p.slug = t.plan
WHERE NOT EXISTS (
  SELECT 1 FROM subscriptions s WHERE s.tenant_id = t.id
);
