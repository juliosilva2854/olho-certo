# Segurança — pente fino (2026-12-23)

Auditoria completa: endpoints (189 rotas), histórico do Git, dependências,
infra/iniciadores, frontend e privacidade. Correções com teste de regressão.
Detalhes: [seguranca-frontend-lgpd.md](seguranca-frontend-lgpd.md) e
[revisao-geral.md](revisao-geral.md).

**Resultado:** 144/144 testes da API, 27/27 do camera-edge, typecheck e
build limpos em API, web e admin. Nenhum segredo real encontrado no Git.

## Contagem por severidade

| Severidade | Achados | Corrigidos | Pendentes |
|---|---|---|---|
| Crítico | 2 | 2 | 0 |
| Alto | 6 | 5 | 1 |
| Médio | ~20 | maioria | alguns (abaixo) |
| Baixo | ~10 | maioria | alguns (abaixo) |

## Críticos corrigidos

1. **Banco/Redis/MediaMTX abertos na LAN** — o `docker-compose` publicava
   5432/6379/8554/8889/8888 em `0.0.0.0`, com senha de banco conhecida de
   quem lê o repositório e Redis/MediaMTX sem autenticação. Agora tudo em
   `127.0.0.1`. Abrir porta exige trocar senha/configurar auth antes.
2. **JWT conhecido na rede local** — o iniciador copiava o `.env.example`
   com o segredo de exemplo e a API sobe na LAN: qualquer aparelho da rede
   poderia forjar token. O iniciador agora gera `JWT_SECRET` aleatório de
   32 bytes quando o atual é curto/do exemplo (sessões caem; relogar).

## Altos corrigidos

- **PIN sem trava efetiva**: PIN errado nunca chegava ao lockout por
  pessoa; força bruta varria os 10 mil PINs de 4 dígitos só com rate-limit
  por IP. Agora teto de falhas por IP+loja e global da loja, com scrypt
  dummy (tempo não revela acerto).
- **Tenant suspenso vendia pelo QR** da mesa; QR e convite de suspenso
  agora respondem 404 genérico.
- **Sessão PIN escapava do terminal**: podia criar tenant, aceitar convite
  (inclusive de dono) e listar lojas. Barrado no servidor.
- **Produção aceitava segredo de exemplo/sandbox**: fail-fast para
  JWT/TOTP fracos ou placeholder, webhook secret curto/sandbox e
  `CORS_ORIGINS=*`; webhook sandbox em produção responde 503.
- **Painel master sem 2FA**: TOTP opcional implementado (setup com senha,
  QR local, 8 códigos de recuperação de uso único, anti-replay, vale no
  master e no web, sem bypass), tokens em `sessionStorage` e bloqueio por
  inatividade de 30 min.

## Alto pendente (decisão de produto)

- **E-mail não verificado**: quem registrar primeiro um e-mail de
  `PLATFORM_ADMIN_EMAILS` vira admin da plataforma; convite para e-mail sem
  conta pode ser reivindicado por quem tiver o link e registrar o e-mail.
  Correção real: verificação de e-mail ou bootstrap único do admin.
  Mitigação parcial: TOTP depois do enrollment. **Recomendação: ativar o
  TOTP já e tratar a verificação de e-mail antes do primeiro cliente.**

## Médios corrigidos (resumo)

Login: tetos anti credential-stuffing (IP e e-mail global), hash dummy
contra enumeração por tempo, senhas comuns recusadas. Rate-limit em
register, refresh/logout, forgot/reset (email bombing) e TOTP global.
Refresh: claim atômico contra corrida de rotação. Webhook de cobrança:
idempotência não envenena mais fatura cancelada. Delivery: `merchantId`
ambíguo entre lojas não entrega na loja errada. Impersonação presa ao
tenant. SSRF: logo/foto recusam host interno/metadata e credencial
embutida; RTSP com validação estrita e sem credencial disfarçada em query.
Token público mascarado em log. Participante do QR expira em 24 h.
Rate-limit em GETs públicos/webhooks, teto de conexões SSE, poda de
buckets. CSV financeiro sem injeção de fórmula. `TRUST_PROXY` explícito.
Frontend: CSP nos dois apps, headers, `safeImageUrl` contra
`javascript:`/`data:`/`blob:`, imagens sem referrer (URL tem token),
confirmação em ação destrutiva do master. Iniciadores: lista fechada de
variáveis do `.env` (`.env` adulterado não sequestra PATH/NODE_OPTIONS),
`git pull --ff-only`, `npm ci`, binários locais sem `npx`, PID+horário
conferidos ao parar, PowerShell por caminho absoluto. Camera-edge: sem
redirect com token, teto de resposta, HTTP puro só em rede privada,
config legível por outros gera aviso. LGPD: poda de retenção configurável
(ocupação 90d, alertas 180d, auditoria 365d) e exportar/anonimizar cliente
de delivery (dono/gerente, auditado).

## Histórico do Git — limpo

12 commits, 374 blobs únicos varridos (inclusive os 237 antigos/
divergentes): **nenhum** `.env` real, chave, certificado, log ou credencial
commitados; só placeholders conhecidos (segredo de exemplo, senha de banco
dev, segredos sandbox documentados, fixtures de teste). **Não há segredo
real para rotacionar nem motivo para reescrever histórico.** `.gitignore`
reforçado: `config.json` do camera-edge (token + senha RTSP), `*.pid`,
`*.pem/*.key/*.p12/*.pfx`, e `apps/admin/.gitignore` criado.

## Dependências

`npm audit` responde 403 neste ambiente (antes/depois indisponível aqui);
substituto foi `npm outdated` + conferência de advisories das versões
travadas. Locks já estavam nas versões corrigidas de CVEs graves recentes
(vite e fastify); piso dos ranges elevado para essas versões, para install
sem lock não resolver versão vulnerável. Pendente: `pg`/`pg-protocol` com
CVE médio sem fix publicado (exposição baixa: parâmetros vêm do `.env`
confiável) — atualizar quando sair. Majors (vite 8 etc.) como tarefa
própria.

## Pendências que dependem do dono

1. Validar no Windows real: iniciador (primeira vez e com `.env` antigo de
   segredo fraco), firewall do Node em rede privada, migration 0013 no
   PostgreSQL da máquina. Rodar `npm audit` onde o endpoint funciona.
2. Senha do banco: se a máquina rodou o compose antigo em rede não
   confiável, rotacionar (compose + `DATABASE_URL` + `ALTER USER`, ou
   recriar o volume). Obrigatório antes de abrir porta/produção.
3. Ativar o TOTP do painel master; decidir se o master fica acessível na
   LAN (5174) ou só em localhost.
4. MediaMTX com câmera real: autenticação por path e versão fixa da
   imagem antes de abrir para a rede da loja.
5. Verificação de e-mail/bootstrap do admin (alto pendente acima).

## Checklist de produção

- [ ] `NODE_ENV=production`, HTTPS em tudo (app, admin, api), HSTS
- [ ] Segredos fortes e únicos: JWT, TOTP_ENCRYPTION_KEY, webhooks reais,
      senha do banco; nada de sandbox/example (a API recusa)
- [ ] `CORS_ORIGINS` explícito, `PUBLIC_BASE_URL` com o domínio,
      `TRUST_PROXY` só atrás de proxy confiável
- [ ] Painel master em subdomínio próprio, TOTP ativo, idealmente VPN ou
      allowlist de IP
- [ ] Backup automático testado (restaurar de verdade), retenção definida
- [ ] Monitoramento/logs com alerta; rate-limit compartilhado (Redis) se
      houver mais de uma instância da API
- [ ] Provedores reais com segredo próprio; e-mail transacional com
      verificação de conta
- [ ] LGPD: política de privacidade, base legal, aviso de câmera, DPO/
      contato, exportação/exclusão de tenant e conta (lacunas no doc de
      frontend/LGPD)
- [ ] Atualizar `pg` quando houver fix; rotina mensal de `npm audit`
