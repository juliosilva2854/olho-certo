# Login com Google — configuração e funcionamento

O Olho Certo aceita entrar com a conta Google no sistema do
cliente (`apps/web`) e no painel master (`apps/admin`), além do
login por e-mail e senha. É OAuth 2.0 com authorization code +
PKCE, validado no servidor (migration `0014`).

Sem as variáveis `GOOGLE_*` configuradas, o login Google fica
**desligado**: `GET /auth/google/config` devolve
`{ "enabled": false }` (o front esconde o botão) e o restante do
sistema funciona igual.

## Como o fluxo funciona

1. O front manda o navegador para
   `GET /auth/google/start?app=web|admin&returnOrigin=<origem do front>`
   (com `&invite=<token>` quando a pessoa veio de um convite).
2. A API redireciona para o Google (`accounts.google.com`) com
   PKCE (S256), `nonce` e um `state` **cifrado** que carrega o
   verificador do PKCE, o app, a origem de retorno já validada e
   o convite.
3. O Google devolve o navegador para
   `GET /auth/google/callback` nesta API. A API troca o código
   pelo `id_token` usando o `client_secret` (que só existe no
   servidor) e valida assinatura RS256 pelas chaves públicas do
   Google (JWKS), emissor, audiência, expiração, `nonce` e
   `email_verified === true` (obrigatório).
4. A API redireciona de volta para
   `{returnOrigin}/auth/google?ticket=...` com um **ticket de uso
   único de 2 minutos** (guardado no banco só como hash). Se a
   pessoa é nova e ainda não tem estabelecimento, vai também
   `&needsTenant=1` e o front pede o nome da loja.
5. O front troca o ticket pela sessão:
   `POST /auth/google/exchange { ticket }` devolve a mesma
   resposta do login por senha (`user`, `tenants`, `accessToken`,
   `refreshToken`) — ou `{ totpRequired: true, challengeToken }`
   se o 2FA estiver ativo, igual ao login por senha, no web e no
   admin. Ticket de cadastro pendente responde
   `409 google_needs_tenant` **sem consumir o ticket**; quem fecha
   o cadastro é `POST /auth/google/complete { ticket, tenantName }`,
   que cria a conta (se nova) + o estabelecimento (dono) e
   devolve a sessão (`201`, com `tenant` além de `tenants`).

Erros voltam como `{returnOrigin}/auth/google?error=<código curto>`,
sem detalhe sensível. `state` adulterado ou origem de retorno não
autorizada responde **400 JSON** — nunca redirect para origem não
validada (nada de open redirect com ticket).

### Vínculo de conta, convite e admin

- **Vínculo:** primeiro pelo `sub` (identificador estável da
  conta Google); senão, e-mail verificado igual ao de uma conta
  existente vincula o `sub` nela, sem duplicar. Se o e-mail já
  está vinculado a **outra** conta Google, erro
  `google_account_conflict`.
- **Convite:** com `invite` no start, e-mail verificado igual ao
  do convite aceita o convite na hora (cria a conta se for nova,
  sem pedir nome de loja). E-mail diferente:
  `google_invite_email_mismatch`, e o convite **não** é consumido.
- **Admin da plataforma:** `PLATFORM_ADMIN_EMAILS` só promove a
  admin no login Google com e-mail verificado (gravando
  `email_verified_at`). **Cadastro e login por senha não promovem
  mais** — antes, qualquer um cadastrava o e-mail do admin com uma
  senha própria e virava admin. Quem já é admin continua admin
  (tirar da lista não rebaixa). Para o primeiro admin: coloque o
  e-mail na lista e entre uma vez com Google.
- **`app=admin`** só completa para admin da plataforma (depois da
  promoção verificada, se for o caso); para os demais volta
  `error=google_not_admin`, sem sessão e sem criar conta.
- Conta criada pelo Google **não tem senha utilizável**. Se a
  pessoa quiser uma senha depois, usa "esqueci minha senha" (o
  link vai para o e-mail comprovado) e define uma.

## Passo a passo no Google Cloud Console

Você precisa de uma conta Google e faz isto uma vez por ambiente
(local e produção podem usar o mesmo cliente OAuth, cadastrando
todos os redirect URIs, ou clientes separados — separados é mais
limpo).

1. Acesse o [Google Cloud Console](https://console.cloud.google.com/)
   e crie um projeto (ex.: `olho-certo`), ou use um existente.
2. Em **APIs e serviços → Tela de consentimento OAuth**
   (*OAuth consent screen*):
   - Tipo de usuário: **Externo** (*External*).
   - Nome do app: `Olho Certo`; e-mail de suporte e e-mail do
     desenvolvedor: o seu.
   - Escopos: só `openid`, `email` e `profile` (são os básicos,
     não sensíveis — não precisa de verificação do Google).
   - Enquanto o app estiver em **Teste** (*Testing*), só os
     e-mails cadastrados como **usuários de teste** conseguem
     entrar. Para liberar para qualquer conta Google, clique em
     **Publicar app** (*Publish app*).
3. Em **APIs e serviços → Credenciais → Criar credenciais → ID do
   cliente OAuth** (*OAuth client ID*):
   - Tipo de aplicativo: **Aplicativo da Web** (*Web application*).
   - **Origens JavaScript autorizadas** (*Authorized JavaScript
     origins*) — as origens dos fronts (o fluxo é por redirect no
     servidor, mas cadastre mesmo assim):
     - `http://localhost:5173` (web local)
     - `http://localhost:5174` (admin local)
     - `https://app.seudominio.com.br` (web em produção)
     - `https://admin.seudominio.com.br` (admin em produção)
   - **URIs de redirecionamento autorizados** (*Authorized
     redirect URIs*) — é o **callback da API**, exato, sem barra
     no final:
     - `http://localhost:3333/auth/google/callback` (local)
     - `https://api.seudominio.com.br/auth/google/callback`
       (produção)
4. O Console mostra o **ID do cliente** e o **segredo do
   cliente**. Guarde o segredo só no `.env` da API — nunca no
   front, nunca no Git. Se vazar, gere outro no Console
   (o antigo pode ser excluído na mesma tela).

### E o IP da rede local (celular/outro PC da loja)?

Aqui vai a parte honesta: **o Google em geral não aceita IP
privado como redirect URI** (ex.:
`http://192.168.0.10:3333/auth/google/callback` costuma ser
recusado no Console ou na hora do login), e fora do `localhost`
ele exige `https`. Ou seja, abrir o web pelo IP da rede — que
funciona para o resto do sistema — **não basta** para o login
Google, porque quem recebe o retorno do Google é a API, e o
endereço dela precisa estar cadastrado e ser aceito.

Alternativas, da mais simples para a definitiva:

1. **Testar no próprio PC com `localhost`** (recomendado para
   desenvolvimento): web em `http://localhost:5173`, admin em
   `http://localhost:5174`, API em `http://localhost:3333` e o
   redirect `http://localhost:3333/auth/google/callback`
   cadastrado. O Google aceita `http` em `localhost`.
2. **Túnel HTTPS temporário** (testar no celular antes de ter
   domínio): exponha a API com um túnel (ex.: Cloudflare Tunnel
   ou ngrok), cadastre
   `https://<endereço-do-túnel>/auth/google/callback` no Console
   e aponte `GOOGLE_REDIRECT_URI` para ele. Se o endereço do
   túnel mudar, tem que atualizar Console e `.env` juntos.
   Atenção: túnel expõe a API para a internet — use só para
   testar e feche depois.
3. **Domínio próprio com HTTPS** (produção de verdade): API em
   `https://api.seudominio.com.br`, fronts nos seus domínios, e
   esses endereços cadastrados no Console e nas variáveis abaixo.

## Variáveis de ambiente (API)

No `.env` da API (`services/api/.env`, modelo em `.env.example`):

```ini
# Os três juntos ligam o login Google; nenhum desliga.
# Só parte deles = a API nem sobe (fail-fast, erro claro no log).
GOOGLE_CLIENT_ID=<id do cliente OAuth>
GOOGLE_CLIENT_SECRET=<segredo do cliente OAuth>
# Exatamente um dos redirect URIs cadastrados no Console:
GOOGLE_REDIRECT_URI=http://localhost:3333/auth/google/callback
# Opcional: origens de retorno extras além de CORS_ORIGINS
# (ex.: o admin em outro domínio). Só a origem, sem caminho.
GOOGLE_ALLOWED_RETURN_ORIGINS=
```

Regras da origem de retorno (`returnOrigin`, para onde o ticket
volta):

- **Fora de produção:** `localhost`, IP privado e `*.local`, em
  qualquer porta (mesma regra do CORS de desenvolvimento), além
  das origens de `CORS_ORIGINS` e
  `GOOGLE_ALLOWED_RETURN_ORIGINS`.
- **Em produção:** só `CORS_ORIGINS` +
  `GOOGLE_ALLOWED_RETURN_ORIGINS`. Coloque as origens reais do web
  e do admin em uma das duas listas, ex.:
  `CORS_ORIGINS=https://app.seudominio.com.br` e
  `GOOGLE_ALLOWED_RETURN_ORIGINS=https://admin.seudominio.com.br`.

Depois de mexer no `.env`, **reinicie a API** e rode as migrations
se ainda não rodou (`npm run migrate` em `services/api` — a
`0014` cria `google_sub`, `email_verified_at` e a tabela de
tickets; ela também invalida os PINs antigos, ver
`docs/login-pin-terminal.md`).

## Como testar

1. Confira se ligou:

   ```bash
   curl -s http://localhost:3333/auth/google/config
   # {"enabled":true}
   ```

2. Abra no navegador (troque a porta para `5174` e `app=admin`
   para testar o painel master):

   ```
   http://localhost:3333/auth/google/start?app=web&returnOrigin=http://localhost:5173
   ```

   Deve cair na tela de escolha de conta do Google e voltar para
   `http://localhost:5173/auth/google?ticket=...` (com
   `needsTenant=1` se for conta nova sem loja).
3. No front, o botão "Entrar com Google" faz esse caminho e a
   tela `/auth/google` troca o ticket pela sessão (ou pede o nome
   da loja e chama o `complete`).

## Códigos de erro do redirect

| Código | Significado |
|---|---|
| `google_cancelled` | pessoa cancelou na tela do Google |
| `google_email_unverified` | e-mail da conta Google não verificado |
| `google_invalid_token` | identidade não validou (assinatura/audiência/expiração/nonce) |
| `google_token_exchange_failed` | troca do código com o Google falhou |
| `google_account_conflict` | e-mail já vinculado a outra conta Google (ou sub/e-mail de contas distintas) |
| `google_invite_invalid` | convite expirado/usado/revogado ou loja suspensa |
| `google_invite_email_mismatch` | convite é para outro e-mail |
| `google_plan_limit` | loja no limite de usuários do plano |
| `google_not_admin` | `app=admin` sem ser admin da plataforma |
| `google_not_configured` | `GOOGLE_*` ausente no servidor |
| `google_missing_code` / `google_failed` | retorno do Google sem código / erro genérico |

Nas rotas JSON: `503 google_not_configured` (start sem config),
`400 google_invalid_return_origin` / `google_invalid_app` /
`google_state_invalid`, `401 google_ticket_invalid` (ticket
usado, expirado ou inexistente), `409 google_needs_tenant`
(exchange de cadastro pendente) e `409 google_ticket_not_pending`
(complete com ticket que não é de cadastro).

## Segurança (resumo)

- PKCE S256 + `nonce`; `state` cifrado (AES-256-GCM) — o
  verificador do PKCE não aparece na URL e adulterar o state
  invalida o retorno.
- `id_token` validado no servidor: assinatura RS256 via JWKS do
  Google (com cache por `kid`), emissor, audiência = seu client
  id, expiração, `nonce` e `email_verified` obrigatório.
- Ticket de uso único, 2 minutos, só hash no banco (sobrevive a
  restart); a sessão nunca viaja no redirect.
- `returnOrigin` com lista branca (sem open redirect); rate-limit
  nas rotas do fluxo; auditoria de vínculo, convite, login e
  promoção de admin.
- `GOOGLE_CLIENT_SECRET` só no servidor. Trocar o `JWT_SECRET`
  invalida states em andamento (10 min) — nada permanente.
