# Olho Certo — PDV com visão do salão

PDV altamente configurável para restaurantes, bares e lanchonetes, compatível
com o padrão dos sistemas em alta no Brasil (Consumer, Saipos, Goomer, Anota AI,
Takeat, Sischef, Colibri/TOTVS) e com um diferencial: **visão computacional no
salão** para detectar mesa vaga, cliente esperando, mesa pedindo atenção e
outros eventos, cruzando câmera + estado do pedido no PDV.

> Status: **Relatórios do dono + pacote do contador** (motivo
> obrigatório em cancelamento de item/comanda/delivery e desconto
> manual acima de limite configurável — padrão 10% do subtotal —,
> gravado com autor/papel; tela Gestão → Relatórios só dono/gerente
> com período configurável e comparativo: curva ABC, pico hora × dia
> da semana, desempenho por garçom/atendente, cancelamentos/descontos
> com motivo, tempo de mesa e giro, margem por produto preço × CMV
> da ficha e vendas por canal; CSV por relatório sem injeção de
> fórmula; pacote mensal do contador em ZIP com 8 CSVs + README
> avisando que o fiscal é **simulado, sem valor fiscal**, download
> auditado; migration 0019; ver `docs/relatorios-contador.md`) sobre
> **Fidelidade e cupons** (pontos por real com ganho
> automático ao fechar comanda identificada por telefone — PDV, QR e
> delivery —, resgate como desconto, expiração por lote FIFO, cupons
> com validade/limites/canal/primeira compra/aniversário validados
> no servidor, snapshot na comanda, saldo público só com telefone +
> código de acesso anti-enumeração, clientes sumidos com cupom de
> retorno único + mensagem pronta; offline não valida cupom/pontos;
> migration 0018; ver `docs/fidelidade-cupons.md`) sobre
> **Reservas e fila de espera** (link público/QR da porta
> p/ reservar com disponibilidade real por janela de capacidade e
> entrar na fila virtual; agenda da equipe com
> confirmar/recusar/sentar abrindo comanda/no-show com tolerância,
> fila presencial+virtual com posição/estimativa/chamar próximo,
> sugestão da câmera quando a mesa vaga — confirmação humana
> sempre; confirmação/lembrete/chamada **simulados** registrados;
> migration 0017; ver `docs/reservas-fila.md`) sobre
> **Adicionais, opções e combos** (grupos de
> modificadores por produto/categoria com obrigatório/min/máx e
> opção precificada, combo com preço fechado + componentes fixos e
> slots de escolha, pizza meio a meio maior/média configurável por
> casa/sabor com observação por metade; validação e preço sempre
> no servidor, snapshot no item, KDS/impressão com escolhas, baixa
> de estoque de componentes/metades/ficha da opção; vale no PDV,
> QR coletivo/individual, delivery próprio e offline;
> migration 0016; ver `docs/adicionais-combos.md`) sobre o
> **Offline-first (PWA)** (app do cliente instalável,
> service worker + cache de leitura por tenant, fila local em
> IndexedDB p/ abrir comanda mesa/balcão, lançar item, pedir conta
> e fechar em dinheiro/manual sem conexão, sincronização em ordem
> com deduplicação por `client_operation_id` e conflito visível p/
> revisão; migration 0015; ver `docs/offline-pwa.md`) sobre o
> **Cardápio interativo configurável** (coletivo × individual
> × ambos, comanda por pessoa, Pix simulado pelo celular, folha de
> QRs p/ imprimir; migration 0011; ver
> `docs/cardapio-interativo.md`) sobre o **Painel Plataforma
> (vendedor)**, sobre a
> **Fase 6 — delivery, estoque/CMV e financeiro** (planos com
> limites/recursos aplicados, assinaturas, cobrança **simulada** com
> régua trial→inadimplente→graça→suspensão→reativação, MRR/churn,
> ficha do cliente com notas, auditoria da plataforma e "ver como"
> somente-leitura; migration 0010; ver
> `docs/plataforma-vendedor.md`), sobre a fase 6
> em 23/12/2026 (canais iFood/99Food/WhatsApp simulados via webhook
> HMAC + simulador, delivery próprio funcional pelo link público com
> taxa por bairro e acompanhamento, entregadores/clientes, estoque com
> ficha técnica, custo médio ponderado e baixa no fechamento,
> financeiro com DRE/fluxo/contas/vendas por canal/CSV; ver
> `docs/delivery-estoque-financeiro.md`), sobre a **Fase 5 — câmera e
> alertas** (câmeras/zonas por mesa, edge local em Python com
> pareamento por token, motor de 7 regras cruzando ocupação + PDV/KDS,
> central de alertas ao vivo, simulador sandbox; ver
> `docs/camera-e-alertas.md`),
> sobre a refatoração visual/UX completa + customização do tenant
> (visual acolhedor e suave, design system novo, tema claro/escuro, 8
> cores de acento por estabelecimento, densidade, sidebar agrupada
> recolhível, busca Ctrl+K, onboarding guiado; ver
> `docs/ux-referencias.md`), sobre dashboard + admin da plataforma e
> sobre as fases 1–4 (fundação multi-tenant, catálogo/salão,
> pedidos/PDV/KDS/QR e pagamentos/fiscal como adaptadores **simulados
> (sandbox)**: nenhum provedor real conectado, nenhuma nota com valor
> fiscal). Dashboard interativo do estabelecimento, admin do SaaS
> (planos/status, suspender/reativar), convite de membro por link e
> recuperação de senha. 196 testes de API + 16 do web (fila offline/SW/opções) + 27 do camera-edge passando.
Nome de trabalho:
> **Olho Certo** ("Seu salão, no olho certo."). Arquitetura e roadmap:
> [`docs/arquitetura.md`](docs/arquitetura.md); adaptadores:
> [`docs/integracoes.md`](docs/integracoes.md); delivery/estoque/
> financeiro: [`docs/delivery-estoque-financeiro.md`](docs/delivery-estoque-financeiro.md);
> gestão: [`docs/admin-e-dashboard.md`](docs/admin-e-dashboard.md);
> fidelidade/cupons: [`docs/fidelidade-cupons.md`](docs/fidelidade-cupons.md);
> relatórios/contador: [`docs/relatorios-contador.md`](docs/relatorios-contador.md);
painel do vendedor: [`docs/plataforma-vendedor.md`](docs/plataforma-vendedor.md).

## Princípios

1. **Modular de verdade**: cada módulo liga/desliga por loja (feature flags).
2. **Offline-first no salão**: caixa e garçom não param se a internet cair;
   sincroniza quando volta (padrão Colibri/Consumer).
3. **Um cadastro só**: produto vale para PDV, cardápio QR, delivery, ficha
   técnica, fiscal e relatórios.
4. **Adaptadores, não acoplamento**: iFood, TEF, Pix, NFC-e/SAT, impressora,
   balança e câmera entram por interfaces plugáveis.
5. **Câmera local primeiro**: vídeo fica na rede do cliente (RTSP/ONVIF);
   para a nuvem sobem só eventos (“mesa 7 vaga há 3 min”), não o stream.
   LGPD: sem reconhecimento facial por padrão.

## Módulos

### Núcleo (MVP)
- **PDV / Caixa**: balcão, mesa, comanda, delivery e retirada na mesma tela;
  abertura/sangria/fechamento, desconto %/R$, divisão de conta, taxa de
  serviço, troco, múltiplas formas de pagamento.
- **Salão configurável**: editor visual do mapa (arrastar mesas, balcão, bar,
  áreas/setores, capacidade, formato), status por cor, tempo de ocupação,
  valor aberto, garçom responsável, fila de espera.
- **Comanda eletrônica / App Garçom**: lançamento pelo celular/tablet,
  adicionais, observações, transferência/junção de mesas, chamada da mesa.
- **Cardápio digital QR interativo**: modo coletivo (comanda da mesa),
  individual (comanda por pessoa, conta/Pix separados) ou ambos —
  cliente pede, acompanha o status ao vivo, chama garçom e pede/paga
  a conta pelo celular (ver `docs/cardapio-interativo.md`).
- **KDS (cozinha/bar)**: fila por praça, tempos por status, repique, impressão
  remota térmica (ESC/POS) como fallback.
- **Catálogo**: categorias, produtos, adicionais, combos, pizza meio a meio,
  ficha técnica/estoque/CMV (fase 2).
- **Usuários e permissões**: dono, gerente, caixa, garçom, cozinha; PIN rápido.
- **Configurações por loja**: módulos, impostos/taxas, horários, impressoras,
  formas de pagamento, regras de alerta, tema/logo.

### Integrações (adaptadores)
- **Delivery**: iFood, 99Food/Keeta, delivery próprio, WhatsApp (Anota AI style).
- **Pagamentos**: Pix (QR dinâmico + confirmação automática), TEF/Smart POS
  (Stone, Cielo, Rede, PagBank…), link de pagamento.
- **Fiscal**: NFC-e / NF-e / SAT / MFE por UF, contingência offline, XML p/ contador.
- **Periféricos**: impressora térmica, balança (self-service por peso),
  leitor de código de barras, gaveta, totem de autoatendimento.

### Visão do salão (diferencial)
- Cadastro de câmeras **RTSP/ONVIF** (Hikvision, Dahua/Intelbras, Reolink,
  genéricas), teste de conexão, substream p/ análise e main p/ visualização.
- **Editor de zonas**: desenhar polígono de cada mesa sobre a imagem da câmera
  e vincular zona ↔ mesa do mapa do salão.
- Detecção local (ex.: Frigate/go2rtc/MediaMTX + modelo tipo YOLO rodando no
  mini-PC do cliente): pessoa presente/ausente por zona, contagem de pessoas.
- **Motor de regras de alerta** (configurável por loja, com tempos e cooldown):
  - `mesa_vaga`: zona vazia + comanda fechada → mesa livre p/ fila de espera.
  - `mesa_ocupada_sem_pedido`: gente sentada há X min e nenhum item lançado
    → “mesa 7 esperando atendimento”.
  - `esperando_pedido`: pedido pronto no KDS / tempo de espera acima do SLA
    → “mesa 7 esperando pedido há 18 min”.
  - `mesa_ociosa`: ocupada, sem consumo novo há X min → sugestão de sobremesa/café.
  - `conta_pedida_sem_pagamento`, `mesa_vaga_suja` (vaga mas comanda/louça —
    heurística + confirmação do garçom), `fila_formando` (pessoas na entrada),
    `camera_offline`, `salao_cheio` (ocupação % acima do limite).
- Alertas em tempo real: painel do salão, push no app do garçom/gerente,
  som configurável, histórico e métricas (tempo médio de mesa, giro, espera).

## Arquitetura proposta

```
[Garçom/Caixa/KDS/QR] ── PWA offline-first ──┐
                                             ├─ API (NestJS ou FastAPI) ─ PostgreSQL
[Totem/Smart POS] ───────────────────────────┘        │  Redis (filas/eventos)
                                                      │  WebSocket (tempo real)
[Câmeras RTSP/ONVIF] ─ Edge local do cliente ─────────┘  só eventos, sem vídeo
   (MediaMTX/go2rtc + detector YOLO/Frigate)             S3-compatível (fotos/XML)
Adaptadores: iFood · Pix/TEF · NFC-e/SAT · impressora ESC/POS · WhatsApp
```

- **Front**: PWA (React/Next ou Vue) — roda em PC do caixa, tablet, celular
  do garçom e totem; instalável e offline.
- **Back**: API modular (monólito modular no MVP; separar só o que escalar).
- **Edge de câmera**: serviço Python local (Docker) no mini-PC/servidor da
  loja; descobre câmera ONVIF, lê RTSP, roda detecção, publica eventos.
- **Multi-loja**: tenant por empresa/loja desde o dia 1 (redes e franquias).

## Como rodar

Três processos em dev: **API na porta 3333**, **web do cliente na
5173** e **painel master do desenvolvedor na 5174** (plataforma
separada, `apps/admin` — não é uma aba do sistema do cliente).

```bash
# terminal 1 — API (Node 24 + Fastify + PostgreSQL 16)
cd services/api
npm ci                                    # instala exatamente o package-lock
npm test                                  # 196 testes, store em memória
cp .env.example .env                      # ajuste DATABASE_URL e gere um JWT_SECRET forte (openssl rand -hex 32)
set -a; . ./.env; set +a                  # carrega o .env (só o SEU .env: ele é executado pelo shell)
npm run migrate && npm run dev            # http://localhost:3333/health

# terminal 2 — web do cliente (React + Vite)
cd apps/web
npm ci
npm run dev                               # http://localhost:5173

# terminal 3 — painel master (só admin da plataforma)
cd apps/admin
npm ci
npm run dev                               # http://localhost:5174
```

Sem PostgreSQL à mão, `ALLOW_MEMORY_STORE=1 npm run dev` sobe a API com dados
em memória só para experimentar (some ao reiniciar). Sem `VITE_API_URL`, os
fronts chamam a API no mesmo host em que foram abertos (porta 3333), e fora
de produção a API libera CORS de qualquer origem da rede local — assim web
e painel master funcionam em `localhost` **e pelo IP da rede** (celular),
e os links gerados (QR de mesa, delivery próprio, convite) já saem com o
IP da máquina em vez de `localhost`. Em produção, `PUBLIC_BASE_URL` (API) /
`VITE_PUBLIC_BASE_URL` (fronts) definem o domínio e nenhum IP interno vaza.
Detalhes: [`services/api/README.md`](services/api/README.md) e
[`apps/web/README.md`](apps/web/README.md).

## Rodar no Windows (iniciador)

Clone o projeto em qualquer pasta e dê dois cliques em
**`iniciar-olho-certo.bat`** na raiz. Ele é portátil (tudo relativo à
pasta do script, sem caminho fixo) e faz o caminho inteiro: confere
git, Node.js (≥ 20; o projeto usa Node 24), npm e Docker — avisando o
que instalar, com link, se faltar algo —, pergunta se quer atualizar
(`git pull --ff-only`, sem merge surpresa), cria o `services/api/.env`
na primeira vez pedindo o e-mail do admin da plataforma
(`PLATFORM_ADMIN_EMAILS`; a promoção a admin exige entrar com esse
e-mail pelo **login Google verificado** — ver docs/login-google.md)
e gera um `JWT_SECRET` forte e único daquela
máquina (o do `.env.example` é conhecido — nunca use ele de verdade),
roda `npm ci` onde faltar dependência (exatamente o `package-lock`,
sobe o banco (`docker compose up -d db`) e espera ele ficar pronto,
roda as migrations e sobe **API (3333), web do cliente (5173) e painel
master (5174) em segundo plano, sem janela de terminal visível** — logs
em `logs/api.log`, `logs/web.log` e `logs/admin.log`. O navegador só
abre depois que os três respondem de verdade; se algo falhar, o
iniciador mostra o fim do log e não abre tela quebrada. No fim ele
mostra os endereços separados: sistema do cliente e painel master, em
`localhost` e no **IP da rede local** (para celular/outros PCs; se o
celular não abrir, permita o Node.js em rede **privada** no firewall do
Windows). Rodar de novo com tudo no ar reaproveita o que já responde.
Para depurar vendo os terminais: `iniciar-olho-certo.bat -Visivel`.
Para parar tudo (API, web, painel master e banco):
**`parar-olho-certo.bat`** (os dados ficam no volume do Docker). Pré-requisitos
na máquina: [Node.js 24 LTS](https://nodejs.org),
[Docker Desktop](https://www.docker.com/products/docker-desktop) aberto
e, para atualizar pelo iniciador, [Git](https://git-scm.com/download/win).

**Se o banco não subir:** o iniciador confere se o Docker Desktop está
respondendo (daemon parado → ele orienta abrir e espera você confirmar
para tentar de novo), detecta **outra cópia do projeto ocupando a porta
5432** (ex.: pasta de um ZIP antigo com o banco ainda ligado), mostra
nome/pasta desse container e **pergunta antes** de parar ele — parar
não apaga dados nem volume, e ele pode ser religado depois com
`docker start <nome>` ou pelo iniciador daquela pasta. Programa fora do
Docker na 5432 (ex.: PostgreSQL instalado direto no Windows) também é
identificado, com orientação, sem encerrar nada sozinho. A prontidão do
banco é medida por conexão TCP real em `127.0.0.1:5432` (protocolo do
Postgres) e pelo healthcheck do container — não só pelo
`docker compose exec pg_isready`, que já falhou no PowerShell 5.1 com o
Postgres pronto; o erro dessa sonda é mostrado uma vez, como
diagnóstico, e não trava a subida. Se o container morrer ou ficar
reiniciando, o iniciador falha cedo em vez de esperar 90 s; em qualquer
falha do banco ele mostra automaticamente `docker compose ps` e as
últimas 40 linhas de `docker compose logs db`, com o que fazer, antes
de pausar.

## Painel de terminal (tudo numa tela só)

Depois da primeira vez com o iniciador, o comando do dia a dia é o
**painel de terminal**: dois cliques em **`olho-certo.bat`** na raiz
(Linux/macOS: `./olho-certo.sh`) abrem uma tela única — Node puro,
zero dependência nova, `scripts/painel.mjs` — com o status ao vivo
de **banco, API (3333), web (5173) e master (5174)** (no ar/parado,
porta, URL `localhost` e no IP da rede), os **logs rolando na mesma
tela** (filtráveis por serviço) e teclas para comandar tudo:

| Tecla | O que faz |
|---|---|
| `1` `2` `3` `4` | liga/desliga banco, API, web, master |
| `Shift+1` … `Shift+4` | reinicia o serviço |
| `i` / `p` | inicia tudo (banco → migrate → API → web → master) / para tudo (confirma) |
| `o` / `O` | abre o sistema / o painel master no navegador |
| `m` / `t` / `a` | migrate / testes (API + web) / atualizar (`git pull --ff-only`) |
| `f` / `c` | filtro de logs (todos/api/web/master/banco) / limpa logs da tela |
| `?` / `q` | ajuda / sair (pergunta: manter os serviços ou parar tudo) |

Fechar o painel **não derruba o sistema** (serviços em segundo
plano, como no iniciador). Ele usa os mesmos `logs/*.log` e
`logs/*.pid` do iniciar/parar existentes — os dois caminhos podem
ser misturados sem quebrar nada — e o banco sobe/para via
`docker compose up -d db` / `stop`, preservando o volume. Sem
terminal (pipe/CI) ele não trava: imprime o status e sai; também
aceita `--status`, `--iniciar/--parar/--reiniciar
tudo|banco|api|web|master`, `--migrate`, `--testes` e
`--atualizar`. O painel não substitui a primeira instalação
(`.env`, `npm ci`, conflito de porta do banco): isso continua com o
`iniciar-olho-certo.bat`, e o painel avisa quando é o caso.
Detalhes: [`docs/painel-terminal.md`](docs/painel-terminal.md).

## Segurança (rede local × produção)

O modo de rodar acima é **desenvolvimento/rede da loja**: API (3333),
web (5173) e painel master (5174) escutam na rede local por HTTP, para
o celular abrir pelo IP e os QRs funcionarem. Isso tem consequências:

- **Qualquer aparelho da mesma rede** alcança as telas de login — e o
  painel master também. Use rede Wi-Fi da loja separada da dos
  clientes, senhas fortes e, se não for usar o master pelo celular,
  prefira abri-lo só neste PC. Tráfego HTTP na rede pode ser lido por
  quem estiver nela (login/token): é aceitável para testar na loja,
  **não** é o desenho de produção.
- **Banco, Redis e MediaMTX** do `docker-compose.yml` escutam só em
  `127.0.0.1`. A senha do banco é a de desenvolvimento (conhecida de
  quem lê o repositório): não abra a porta 5432 para a rede sem trocar
  a senha no compose **e** no `DATABASE_URL` do `services/api/.env`
  (banco já criado: troque também dentro dele, `ALTER USER`, ou recrie
  o volume perdendo os dados de teste).
- **Segredos de exemplo/sandbox** (`.env.example`, segredos HMAC
  documentados dos webhooks simulados) são públicos de propósito e só
  valem para provedor simulado. Provedor real exige segredo próprio
  forte no `.env`; em produção (`NODE_ENV=production`) a API exige
  `JWT_SECRET` de 32+ caracteres e não aceita o comportamento sandbox.
- **Nunca commite** `services/api/.env`, `logs/` (o log de dev pode
  conter link de recuperação de senha) nem
  `services/camera-edge/config.json` (token do edge + senha de
  câmera). O `.gitignore` já cobre os três.
- **Produção de verdade** (quando sair da loja): HTTPS com domínio
  (`PUBLIC_BASE_URL`/`VITE_PUBLIC_BASE_URL`, `CORS_ORIGINS` fechado),
  `NODE_ENV=production`, segredos fortes e únicos por instalação,
  banco sem porta publicada, backup do volume e `npm audit` limpo
  antes de cada publicação.

## Roadmap

- **Fase 0 — Protótipo navegável** ✅: mapa do salão editável, PDV, KDS e
  painel de alertas com câmera simulada (Space no Muse, identidade Olho Certo).
- **Fase 1 — Fundação** ✅: API multi-tenant (estabelecimentos, usuários,
  papéis owner/manager/cashier/waiter/kitchen), auth com refresh rotativo,
  migrations PostgreSQL (incl. base de catálogo/salão), auditoria, testes.
- **Fase 2 — Catálogo + salão** ✅: CRUD de categorias/produtos (preço em
  centavos, praça cozinha/bar) e áreas/mesas com mapa visual arrastável,
  web React com login/cadastro, troca de estabelecimento e equipe.
  Cardápio QR ficou para a fase 3, junto com pedidos.
- **Fase 3 — Pedidos/PDV/KDS** ✅: comandas mesa/balcão/retirada/delivery,
  itens com snapshot e praça, KDS com avanço de status, fechamento com
  desconto %/R$, taxa de serviço, divisão, pagamentos múltiplos e troco,
  caixa (abertura/sangria/suprimento/fechamento com resumo), cardápio QR
  público por mesa (pedir, chamar garçom, pedir conta) e tempo real via
  SSE com ticket curto (Redis/pub-sub e offline-first ficam para evolução).
- **Fase 4 — Pagamentos/fiscal (adaptadores)** ✅: configuração por
  estabelecimento (só `secret_ref`, nunca segredo em claro), Pix estático/
  dinâmico com BR Code + CRC e webhook HMAC idempotente, TEF simulado com
  NSU/autorização e estorno, fiscal simulado (autorizado/rejeitado/
  contingência/cancelamento, DANFE simplificado, NCM/CFOP/CSOSN por
  produto/categoria) e fila de impressão ESC/POS por praça — tudo sandbox,
  pronto para plugar provedor real (ver `docs/integracoes.md`).
- **Gestão (entre as fases 4 e 5)** ✅: dashboard interativo do
  estabelecimento (KPIs com variação, vendas por hora/dia, top produtos,
  formas de pagamento, KDS, caixa; ao vivo via SSE), admin da plataforma
  (`platform_role`, bootstrap por `PLATFORM_ADMIN_EMAILS` via login Google verificado, planos
  trial/básico/pro, suspender/reativar tenant), convite de membro por link
  e recuperação de senha com adaptador de e-mail simulado
  (ver `docs/admin-e-dashboard.md`).
- **Painel master / vendedor (depois da fase 6)** ✅: plataforma
  **separada** do sistema do cliente (`apps/admin`, porta 5174, login
  próprio que só aceita admin da plataforma; o app do cliente não
  carrega nada dele no bundle): planos
  editáveis com preço/limites/recursos aplicados de verdade (409/403
  de upgrade, bypass do admin), assinaturas e faturas de cobrança
  **simulada** (Pix/boleto/cartão sandbox + webhook HMAC idempotente),
  régua automática com graça configurável, MRR/receita/trials/
  inadimplentes/churn/crescimento, ficha do cliente (uso x limites,
  faturas, notas internas, ações), auditoria da plataforma e
  impersonação somente-leitura cercada (migration 0010; ver
  `docs/plataforma-vendedor.md`). Gateway real, e-mail de cobrança e
  NFS-e da assinatura são os próximos passos comerciais.
- **Login com Google** ✅: OAuth 2.0 (authorization code + PKCE)
  no web e no painel master, com vínculo por `sub`/e-mail
  verificado, convite aceito pelo Google, cadastro com nome da
  loja no `complete`, TOTP depois do Google igual ao login por
  senha e promoção a admin da plataforma **só** com e-mail Google
  verificado (senha não promove mais). Desligado sem as envs
  `GOOGLE_*`; configuração parcial nem sobe (migration 0014; ver
  `docs/login-google.md` — inclui o passo a passo no Google Cloud
  e por que IP privado da rede local não serve de redirect).
- **Login rápido por PIN (terminal da equipe)** ✅: dono/gerente
  define PIN de 8 dígitos por pessoa na tela Equipe (hash scrypt,
  único por estabelecimento); no terminal compartilhado, aba "PIN da
  equipe" com o estabelecimento lembrado no aparelho e teclado
  numérico grande — entra direto com o papel da pessoa. Sessão curta
  (60 min, sem refresh), botão bloquear/trocar usuário, bloqueio
  automático por inatividade configurável (padrão 5 min), trava após
  tentativas erradas e auditoria. PIN **não** abre financeiro,
  configurações, equipe, integrações nem o painel master
  (migrations 0012/0014 — PINs antigos de 4–6 dígitos foram
  invalidados e precisam ser redefinidos; ver
  `docs/login-pin-terminal.md`).
- **UX (entre as fases 4 e 5)** ✅: refatoração visual completa —
  design system acolhedor (creme quente, raios generosos, sombras
  difusas, ícones SVG próprios), tema claro/escuro, customização por
  tenant (cor de acento de paleta fechada, nome/logo, mensagem do QR,
  taxa de serviço padrão, gorjeta sugerida) e preferências do usuário
  (tema/densidade/sidebar), menus agrupados, command palette Ctrl+K,
  microinterações com `prefers-reduced-motion`, onboarding guiado
  (ver `docs/ux-referencias.md`).
- **Fase 5 — Câmera/alertas** ✅: câmeras e zonas por mesa, edge local
  (Python, pareamento por token, fontes/detectores plugáveis), motor de
  7 regras cruzando ocupação + PDV/KDS com dedupe/auto-resolve, central
  de alertas ao vivo, simulador sandbox (ver `docs/camera-e-alertas.md`).
  Hardware real (câmera RTSP, modelo de detecção calibrado) é o próximo
  passo de validação.
- **Fase 6 — Delivery/estoque/financeiro** ✅: canais iFood/99Food/
  WhatsApp como adaptadores simulados (webhook HMAC idempotente +
  simulador sandbox) e delivery próprio funcional (link público com
  token, taxa por bairro, pedido mínimo, horário, acompanhamento),
  kanban de pedidos integrado ao KDS com entregadores e clientes,
  estoque com insumos (g/ml/un, custo médio ponderado em milésimos de
  centavo), ficha técnica com baixa no fechamento, CMV do período e
  alerta de estoque baixo, financeiro com lançamentos, contas a
  pagar/receber, DRE, fluxo de caixa, vendas por canal e CSV
  (ver `docs/delivery-estoque-financeiro.md`). Roadmap de fases
  completo; próximos passos são validações e integrações reais:
  PostgreSQL de verdade, hardware de câmera, credenciamento
  iFood/99Food/WhatsApp Business, provedores Pix/TEF/fiscal reais,
  fidelidade e BI multi-loja.

## Decisões em aberto

1. Começar pelo protótipo visual aqui no Muse ou já pelo repositório de código?
2. Segmento inicial: restaurante/bar com salão, pizzaria, hamburgueria ou todos?
3. A câmera é de um cliente real (qual marca/modelo?) ou é conceito p/ vender?
4. Fiscal/TEF já no MVP ou só depois de validar o salão + alertas?
