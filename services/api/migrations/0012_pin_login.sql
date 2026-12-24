-- Olho Certo — login rápido por PIN da equipe (terminal compartilhado).
-- PIN de 4-6 dígitos por membership: guardado só como hash scrypt
-- (pin_hash, mesmo formato da senha). pin_lookup é um HMAC do PIN com
-- o segredo do servidor, único por tenant, p/ identificar a pessoa só
-- pelo PIN sem varrer hashes; nunca guarda o PIN em claro.
-- Tentativas erradas contam e travam temporariamente (pin_locked_until).

ALTER TABLE memberships
  ADD COLUMN pin_hash text,
  ADD COLUMN pin_lookup text,
  ADD COLUMN pin_failed_attempts integer NOT NULL DEFAULT 0
    CHECK (pin_failed_attempts >= 0),
  ADD COLUMN pin_locked_until timestamptz,
  ADD COLUMN pin_updated_at timestamptz;

CREATE UNIQUE INDEX memberships_pin_lookup_unique
  ON memberships (tenant_id, pin_lookup)
  WHERE pin_lookup IS NOT NULL;

-- Bloqueio automático da sessão de PIN por inatividade (minutos;
-- 0 = nunca bloquear sozinho). Configurável por estabelecimento.
ALTER TABLE tenant_settings
  ADD COLUMN pin_auto_lock_minutes integer NOT NULL DEFAULT 5
    CHECK (pin_auto_lock_minutes BETWEEN 0 AND 60);
