# Login rápido por PIN — terminal da equipe

No balcão, ninguém quer digitar e-mail e senha a cada troca de
turno. O login por PIN resolve: cada pessoa da equipe tem um PIN
de **8 dígitos** e entra direto, com o papel dela, num teclado
numérico grande.

> **Atenção (migration 0014):** o PIN passou de 4–6 para 8
> dígitos e os **PINs antigos foram invalidados** — o espaço de
> 4 dígitos era pequeno demais para um código que sozinho abre a
> sessão da pessoa. Depois de atualizar, o dono/gerente precisa
> **redefinir o PIN de cada pessoa** na tela Equipe (8 dígitos);
> até lá, ninguém entra por PIN (e-mail e senha e login Google
> seguem normais). Não há conversão automática: o PIN em claro
> nunca foi guardado.

## Como usar

1. **Dono ou gerente define o PIN** na tela **Equipe**: botão
   "Definir PIN" (ou "Trocar PIN") ao lado da pessoa. O PIN tem
   **8 dígitos** e é único dentro do estabelecimento — é ele que
   identifica quem está entrando. Gerente não mexe no PIN do dono.
   PIN com menos ou mais de 8 dígitos é recusado
   (`PIN deve ter 8 dígitos`).
2. **No terminal compartilhado**, abra o sistema, aba
   **"PIN da equipe"**. Na primeira vez, informe o código do
   estabelecimento (o slug, ex.: `bar-do-julio`); ele fica
   lembrado naquele aparelho. Depois é só digitar o PIN.
3. **Trocar de usuário**: menu do usuário → "Bloquear / trocar
   usuário". A sessão também **bloqueia sozinha** após o tempo
   sem uso configurado em **Configurações → Operação**
   (padrão 5 minutos; 0 = nunca).

## Limites de segurança (de propósito)

- O PIN é guardado só como **hash scrypt** (igual à senha) mais
  um índice HMAC com o segredo do servidor para localizar a
  pessoa. Nunca em texto claro, nunca exibido depois de salvo.
  Trocar o `JWT_SECRET` invalida os índices: os PINs precisam
  ser redefinidos (as senhas não são afetadas).
- A sessão de PIN dura **60 minutos**, **não tem refresh token**
  e fica presa ao estabelecimento do terminal — mesmo que a
  pessoa participe de outras lojas, ela não troca de loja por PIN.
- **PIN não abre área sensível**: financeiro, equipe, convites,
  integrações e escrita de configurações respondem
  `403 pin_not_allowed` pedindo login com senha completa (se o
  papel permitir). O **painel master nunca aceita PIN**, mesmo
  para o administrador da plataforma.
- Tentativas: limite por IP+loja (20 a cada 15 min) e trava da
  pessoa por 15 minutos após 5 verificações falhas. PIN errado
  e loja inexistente devolvem o mesmo erro genérico.
- **Auditoria**: definição/desativação de PIN e cada entrada
  (sucesso ou falha) ficam registradas.

## API

| Rota | Quem | O quê |
|---|---|---|
| `PUT /tenants/:id/members/:userId/pin` | dono/gerente | define/troca o PIN (409 se já usado na loja) |
| `DELETE /tenants/:id/members/:userId/pin` | dono/gerente | desativa o PIN |
| `GET /public/terminal/:slug` | público | confirma a loja do terminal (não lista equipe) |
| `POST /auth/pin-login` | público | `{ tenantSlug, pin }` → sessão curta presa à loja |

Migration `0012_pin_login.sql`: colunas de PIN em `memberships`
(hash, índice único parcial por tenant, contador/trava) e
`pin_auto_lock_minutes` em `tenant_settings`. Migration
`0014_google_login_pin8.sql`: PIN passa a 8 dígitos e invalida os
PINs antigos (hash/lookup limpos, contadores zerados) — redefinir
na tela Equipe.
