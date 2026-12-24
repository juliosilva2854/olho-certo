-- Olho Certo — 2FA TOTP opcional do admin da plataforma (painel
-- master). Segredo cifrado em repouso (AES-256-GCM na aplicação,
-- chave derivada de TOTP_ENCRYPTION_KEY ou do JWT_SECRET);
-- enabled_at NULL = setup pendente aguardando confirmação.
-- last_used_step barra replay do mesmo código.
CREATE TABLE user_totp (
  user_id          uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_encrypted text NOT NULL,
  enabled_at       timestamptz,
  last_used_step   bigint,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Códigos de recuperação do 2FA: só o SHA-256, uso único.
CREATE TABLE user_recovery_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  text NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, code_hash)
);
CREATE INDEX user_recovery_codes_user_idx
  ON user_recovery_codes (user_id) WHERE used_at IS NULL;
