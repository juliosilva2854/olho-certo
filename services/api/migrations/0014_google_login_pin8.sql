-- Olho Certo — login com Google (OAuth 2.0 / OpenID Connect) e
-- PIN de terminal com 8 dígitos.
--
-- Google: a conta é vinculada pelo "sub" (identificador estável da
-- conta Google, nunca muda com troca de e-mail). email_verified_at
-- registra quando o e-mail foi comprovado (hoje: login Google com
-- email_verified=true) — é essa comprovação que autoriza a promoção
-- a admin da plataforma via PLATFORM_ADMIN_EMAILS; cadastro/login
-- por senha NÃO promove mais (qualquer um cadastrava o e-mail do
-- admin com uma senha qualquer e virava admin).
ALTER TABLE users
  ADD COLUMN google_sub text,
  ADD COLUMN email_verified_at timestamptz;

CREATE UNIQUE INDEX users_google_sub_unique
  ON users (google_sub)
  WHERE google_sub IS NOT NULL;

-- Ticket de uso único entre o callback do Google e o front
-- (GET /auth/google/callback -> redirect com ?ticket=... ->
-- POST /auth/google/exchange|complete). Guardado só como hash
-- SHA-256, expira em 2 minutos e é consumido atomicamente
-- (used_at). kind='needs_tenant' = identidade Google comprovada,
-- mas falta criar o estabelecimento (usuário novo sem convite, ou
-- usuário existente sem tenant): o ticket carrega sub/e-mail/nome
-- comprovados p/ o complete criar conta+tenant sem nova ida ao
-- Google. Sobrevive a restart da API (tabela, não memória).
CREATE TABLE google_login_tickets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash  text NOT NULL UNIQUE,
  kind        text NOT NULL CHECK (kind IN ('session', 'needs_tenant')),
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  google_sub  text NOT NULL,
  email       text NOT NULL,
  name        text NOT NULL,
  app         text NOT NULL CHECK (app IN ('web', 'admin')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX google_login_tickets_expires_idx
  ON google_login_tickets (expires_at);

-- PIN de terminal passa a ter 8 dígitos (antes 4-6): o espaço de
-- 4 dígitos (10 mil) é pequeno demais p/ um identificador que
-- sozinho abre a sessão da pessoa no terminal, mesmo com trava e
-- rate-limit. PINs antigos são INVALIDADOS aqui (hash e lookup
-- limpos, contadores zerados): dono/gerente precisa redefinir o
-- PIN de cada pessoa na tela Equipe com 8 dígitos — não há como
-- converter, pois o PIN em claro nunca foi guardado.
UPDATE memberships
SET pin_hash = NULL,
    pin_lookup = NULL,
    pin_failed_attempts = 0,
    pin_locked_until = NULL,
    pin_updated_at = now(),
    updated_at = now()
WHERE pin_hash IS NOT NULL OR pin_lookup IS NOT NULL;
