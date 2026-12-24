# Segurança do frontend, painel master (2FA) e privacidade/LGPD

Frente C da auditoria de segurança. O que foi corrigido no código,
o que ficou como decisão documentada e o plano das lacunas.

## XSS (armazenado/refletido)

- **Sem sinks de HTML**: nenhum `dangerouslySetInnerHTML`/`innerHTML`
  nos dois frontends; nomes, observações e mensagens renderizam como
  texto do React (escapado). Não há markdown renderizado.
- **Único `document.write`** é a janela de impressão
  (`OrderModal.printMonospaceText`): título e texto passam por
  `escapeHtml` (agora incluindo aspas) e a janela abre com
  `opener = null`.
- **URLs de imagem** (`logoUrl`, `imageUrl` de produto, snapshot de
  câmera): a API já só aceita `http(s)`; o frontend ganhou
  `safeImageUrl` (web e admin, `src/lib.ts`) aplicado em avatar/logo,
  prévia do catálogo, foto do cardápio público/delivery — barra
  `javascript:`, `data:` (SVG com script), `blob:` e `//host` mesmo
  se um registro antigo/importado escapar da API. Imagens externas
  vão com `referrerPolicy="no-referrer"` (a URL do QR/delivery tem
  token no caminho e não pode vazar no Referer).
- **Links gerados** (QR de mesa, delivery, convite) são montados de
  caminho interno + base conhecida; `target="_blank"` sempre com
  `rel="noreferrer"`.

## CSP, headers e clickjacking

- Build dos dois apps injeta `<meta Content-Security-Policy>` via
  plugin no `vite.config.ts`: `script-src 'self'` (o script
  anti-flash de tema saiu do inline para `public/theme-init.js`),
  `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`,
  `frame-src 'none'`. `style-src` mantém `'unsafe-inline'` (estilos
  inline do React) e `connect-src`/`img-src` aceitam `http(s)`
  porque API e imagens vivem em outro host/porta na rede local.
- Dev/preview do Vite mandam `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`
  e `Cache-Control: no-store`; o preview soma a CSP com
  `frame-ancestors 'none'`. A API já manda os mesmos headers nas
  respostas JSON.
- **Produção atrás de servidor estático**: replicar os headers no
  servidor (`frame-ancestors`/X-Frame-Options não funcionam via
  meta). Exemplo Caddy:

  ```
  header {
    Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; connect-src 'self' https: wss:; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'; worker-src 'self' blob:; manifest-src 'self'"
    X-Frame-Options "DENY"
    X-Content-Type-Options "nosniff"
    Referrer-Policy "no-referrer"
    Cache-Control "no-store"
  }
  ```

  Em produção com domínio, estreitar `connect-src`/`img-src` para as
  origens reais (API e CDN de imagens) e avaliar HSTS no servidor.

## Tokens no navegador (decisão)

- **Web do cliente**: access (15 min) + refresh rotativo (30 dias,
  com detecção de reuso que revoga a sessão) em `localStorage`.
  É o que permite o terminal do PDV sobreviver a reload/turno.
  Risco residual: um XSS futuro leria o refresh — mitigado por CSP
  fechada, ausência de sinks de HTML e `safeImageUrl`. A correção
  estrutural é refresh em cookie `httpOnly; Secure; SameSite` +
  CSRF, que exige redesenho da API (CORS com credenciais, domínio
  único) — fica como próximo passo antes de hospedar para terceiros,
  não como remendo parcial.
- **Painel master**: tokens migraram para `sessionStorage` (só na
  aba; fechar a aba encerra), o legado em `localStorage` é limpo na
  carga, e há **bloqueio por inatividade de 30 min** (revoga o
  refresh e volta ao login). Token nunca vai em URL; o SSE usa
  ticket curto próprio (60 s) e a API mascara token de caminho/query
  nos logs.
- Senha/PIN/código: `autoComplete` correto (`current-password`,
  `new-password`, `one-time-code`; PIN e segredos de integração com
  `off`), PIN nunca exibido depois de salvo.

## Painel master e 2FA TOTP (implementado)

2FA opcional do admin da plataforma, migration `0013`:

- **Ativar**: no painel master, "Segurança da conta · 2FA" →
  confirma a senha → QR (gerado no navegador; o segredo não vai a
  serviço externo) ou chave manual → confirma com código de 6
  dígitos. Só ativa com código válido; setup pendente não trava o
  login e pode ser refeito.
- **Login**: com 2FA ativo, `POST /auth/login` com senha certa
  devolve `{ totpRequired, challengeToken }` (desafio assinado de
  5 min, **sem tokens**) e o login fecha em `POST /auth/login/totp`
  com código do autenticador ou de recuperação. Vale para painel
  master **e** web — não há caminho sem o segundo fator. Rate-limit
  de 10 tentativas/15 min por IP+usuário; anti-replay por
  `last_used_step` (código aceito nunca vale de novo).
- **Recuperação**: 8 códigos de uso único (80 bits), mostrados uma
  vez na ativação/regeneração; no banco só o SHA-256. Regenerar
  exige senha + código e invalida os antigos.
- **Desativar**: só com senha + código (confirmação na tela).
  Ativar/desativar **revoga todos os refresh tokens** — o próximo
  login já prova o novo fluxo.
- **Segredo em repouso**: cifrado com AES-256-GCM; chave derivada de
  `TOTP_ENCRYPTION_KEY` (recomendado em produção) ou do
  `JWT_SECRET`. **Trocar a chave** torna o segredo ilegível: entre
  com um código de recuperação, desative e reconfigure. Sem código
  de recuperação e sem autenticador, a saída é manual no banco
  (`DELETE FROM user_totp/user_recovery_codes WHERE user_id=…`)
  com acesso de operador — documentado aqui de propósito, sem
  endpoint de bypass.
- Ações destrutivas do master (suspender, cancelar assinatura,
  excluir nota, desativar 2FA) pedem confirmação; impersonação é
  somente-leitura, 15 min, presa a um tenant, auditada, e o token
  fica só em memória (nunca em storage/URL). Sessão expira por
  inatividade (30 min), ao fechar a aba e no logout (revoga refresh).

## Privacidade/LGPD — inventário técnico

| Dado pessoal | Onde | Observação |
|---|---|---|
| Equipe: nome, e-mail, senha (scrypt), PIN (scrypt+HMAC), papel | `users`, `memberships` | PIN nunca em claro/exibido |
| Cliente delivery: nome, telefone, endereço | `customers`, snapshot em `delivery_orders` + `orders.customer_name`, observação do pedido | exportar/anonimizar implementados |
| Participante do QR: apelido opcional | `order_participants.name` | sem contato; token só como hash |
| Entregador: nome, telefone | `couriers` | cadastro do tenant |
| Câmera/ocupação: contagem por mesa, confiança, horário | `occupancy_events`, `alerts` | sem vídeo, sem reconhecimento facial; snapshot é URL manual da sessão, não salva |
| Auditoria: ator, ação, metadados | `audit_log`, `platform_audit_log` | sem nome/telefone de cliente; promoção de admin grava o e-mail do próprio admin |
| Notas internas da plataforma sobre o cliente | `tenant_notes` | só o master vê; pode conter dado pessoal se o operador escrever |
| Tokens/sessões | `refresh_tokens`, resets, convites (hash) | poda de expirados |
| Financeiro/fiscal do tenant | pedidos, pagamentos, documentos | retenção fiscal/contábil prevalece sobre eliminação |

### Retenção e poda (implementado)

Varredura diária (`RETENTION_SCAN_SECONDS`, padrão 86400; 0 desliga)
+ `POST /admin/retention/run` no master, auditado. Prazos
configuráveis por env:

- `occupancy_events`: `OCCUPANCY_RETENTION_DAYS` (padrão **90**)
- alertas resolvidos: `RESOLVED_ALERT_RETENTION_DAYS` (padrão **180**)
- `audit_log` + `platform_audit_log`: `AUDIT_RETENTION_DAYS`
  (padrão **365**)
- refresh tokens expirados, resets e convites usados/expirados:
  apagados na poda.

Nunca poda dado operacional/financeiro/fiscal. Logs da API: headers
de credencial redigidos, URL mascarada (token de caminho/query),
sem corpo de requisição — nome/telefone de cliente não vão para log.

### Exportação e eliminação (implementado p/ cliente de delivery)

- `GET /tenants/:id/customers/:id/export` — JSON com cadastro +
  pedidos do cliente. Só dono/gerente, PIN de terminal não abre,
  auditado (`customer.export`, sem PII no metadado). Botão
  "Exportar dados" na aba Clientes do delivery.
- `POST /tenants/:id/customers/:id/anonymize` — nome/telefone/
  endereço viram placeholders irreversíveis e os snapshots
  (endereço, bairro, observação, nome na comanda) são limpos;
  valores/histórico ficam para fins fiscais. Botão "Anonimizar"
  com confirmação. Se o mesmo telefone pedir de novo, nasce um
  cadastro novo (o anonimizado não é reidentificado).

### Lacunas e plano (não implementado)

1. **Exportação/exclusão de tenant e de conta de usuário**: hoje não
   há "apagar minha conta/loja". Plano: exportação completa do
   tenant (JSON/CSV por domínio) p/ o dono; exclusão com período de
   graça, anonimização de equipe e retenção fiscal mínima
   (documentos/pagamentos) antes do hard delete em cascata.
2. **Participantes do QR e comandas avulsas** (`customer_name` de
   balcão): apelidos/nomes soltos sem vínculo de cadastro; entram na
   poda por idade junto com pedidos antigos quando houver política
   de arquivamento de comandas (hoje pedidos não são podados).
3. **Base legal, política de privacidade, termos, encarregado
   (DPO) e aviso de câmera no salão**: texto jurídico/operacional,
   fora do código; necessário antes de vender para terceiros.
4. **Backups**: retenção e criptografia do backup do PostgreSQL
   precisam acompanhar os prazos acima (poda no banco vivo não
   apaga backup antigo).
5. **Cookie httpOnly p/ refresh** (ver "Tokens no navegador") e
   estreitar CSP em produção com domínio.
6. **2FA para donos de tenant** (hoje só admin da plataforma): o
   desenho atual (desafio no login) já suporta; falta liberar o
   setup fora de `/admin/*` e a tela no web.
