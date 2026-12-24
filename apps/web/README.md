# Olho Certo — Web

Front de produção do Olho Certo (React + Vite + TypeScript, CSS próprio,
sem biblioteca de UI nem fonte web — pilha de fontes do sistema).
Identidade acolhedora (fase 6): fundo creme quente, superfícies claras,
grafite suave e cor de acento do estabelecimento (verde "certo" é o
padrão), tema escuro quente equivalente, logo olho com check na cor do
tenant, tagline *"Seu salão, no olho certo."*
Arquitetura geral em [`../../docs/arquitetura.md`](../../docs/arquitetura.md).

## Rodar local

Pré-requisitos: Node 24+ e a API rodando (`services/api`, porta 3333).

```bash
cd apps/web
npm ci
npm run dev        # http://localhost:5173
```

A porta **5173** é fixa no `vite.config.ts` (origem liberada no CORS da
API em desenvolvimento).

## Variáveis de ambiente

| Variável | Padrão | Descrição |
|---|---|---|
| `VITE_API_URL` | `http://localhost:3333` | URL base da API |

Só crie um `.env` se a API estiver em outro endereço:
`cp .env.example .env` e ajuste. Variáveis `VITE_*` entram no bundle —
nunca coloque segredo aqui.

## Scripts

```bash
npm run dev         # desenvolvimento com HMR (porta 5173)
npm run typecheck   # tsc --noEmit
npm run build       # typecheck + build de produção em dist/
npm run preview     # serve o dist/ na porta 5173
npm test            # fila offline + service worker (node:test)
```

## O que tem (fase 2)

- **Login e cadastro** — cadastro cria o estabelecimento e o dono.
  Erros da API (`{ error: { code, message } }`) aparecem em linguagem
  amigável no formulário.
- **Sessão** — tokens em `localStorage`; ao abrir logado, `GET /me`
  restaura a sessão. Access token vencido (401) dispara **um** refresh
  rotativo compartilhado entre requisições simultâneas e repete a chamada
  uma vez; se o refresh for recusado, volta para o login. Logout revoga
  o refresh no servidor.
- **Estabelecimentos** — seletor no topo/sidebar, tela de escolha quando
  há vários e nenhum selecionado, tenant ativo persistido, papel visível
  e criação de novo estabelecimento. Quem não é `owner`/`manager` vê
  catálogo e salão em **modo leitura** (sem botões de escrita; a API
  continua impondo a regra).
- **Início** — na fase 2 era um resumo com contagens; a fase 5 trocou
  pelo dashboard (abaixo).
- **Catálogo** — categorias (CRUD, ordem, ativar/desativar, exclusão com
  confirmação e tratamento do 409 quando há produtos) e produtos (busca,
  filtro por categoria e praça, preço em R$ convertido para centavos,
  praça cozinha/bar/balcão/nenhuma, ativar/desativar, excluir).
- **Salão** — áreas/setores (CRUD) e mapa visual das mesas por
  `posX`/`posY` (percentuais 0–100): arrastar com mouse ou toque
  reposiciona e salva via `PATCH` ao soltar; clique abre a edição.
  Formatos quadrada/redonda/retangular/balcão e cor por status com
  legenda (verde livre, cinza ocupada, âmbar esperando, azul conta
  pedida, roxo reservada, verde-azulado limpeza; vermelho fica para o
  "estourado" dos alertas da fase da câmera).
- **Equipe** — membros e papéis; `owner`/`manager` adiciona por e-mail
  (a pessoa precisa já ter conta), muda papel e remove, com as mensagens
  403/409 da API (último dono, só dono concede dono etc.).
- Responsivo: sidebar no desktop, barra superior + navegação inferior
  no celular. Estados de carregando/erro/vazio em todas as listas,
  formulários em modal e confirmações em diálogo.

## O que tem (fases 3-4)

- **Navegação** — Início, PDV, KDS, Catálogo, Salão, Caixa, Equipe e
  Integrações.
  Papel `kitchen` cai direto no KDS (marcado "principal" na navegação);
  Caixa aparece como "restrito" para garçom/cozinha e a tela explica a
  regra (fechar conta e operar caixa é de dono/gerente/caixa; o servidor
  continua sendo a autoridade).
- **PDV** — mapa ou lista de mesas com cor por status (verde livre,
  cinza ocupada, âmbar esperando, azul conta pedida, roxo reservada),
  total aberto e tempo de comanda; mesa livre abre comanda, ocupada abre
  a existente (inclusive no 409 de corrida, via `details.orderId`).
  Comandas de balcão/retirada/delivery com nome do cliente opcional e
  lista das abertas fora de mesa.
- **Comanda** (modal grande) — itens agrupados por status com praça e
  selo "via QR", lançamento com busca + categorias, quantidade e
  observação, cancelar item pendente, transferir de mesa, pedir a conta
  e cancelar a comanda (dono/gerente, com confirmação e motivo).
  Fechamento: desconto em % ou R$, taxa de serviço (padrão das
  Configurações do estabelecimento, editável), divisão por N com valor
  por pessoa, pagamentos múltiplos
  com atalho "restante", troco calculado e confirmação com resumo.
  A prévia calcula desconto sobre o subtotal e taxa sobre
  (subtotal − desconto); o valor que vale é o retornado pela API.
  Item não entregue bloqueia o fechamento na tela (o servidor também
  recusa com 409).
- **KDS** — colunas Pendente/Preparando/Pronto, filtro por praça
  (todas/cozinha/bar/balcão), cartão com mesa ou tipo, quantidade,
  observação destacada, tempo decorrido ao vivo (âmbar > 10min,
  vermelho > 20min) e botão grande de avançar para toque.
- **Caixa** — abrir turno com fundo, sangria/suprimento com valor e
  motivo, resumo do turno (vendas por método, esperado em dinheiro,
  comandas fechadas) e fechamento informando o contado, com diferença
  antes e depois de confirmar.
- **QR da mesa** (Salão, dono/gerente) — link completo copiável, imagem
  do QR (lib leve `qrcode`, carregada sob demanda) com download em PNG
  e rotação do token com aviso de que o antigo para de funcionar.
  Token existente não exibível (`token: null, exists: true`) é explicado
  na tela: só rotacionando dá para ver um novo.
- **Cardápio público** — `/menu/:token` sem login (detectado no
  `main.tsx`, sem roteador): nome do estabelecimento, mesa, cardápio por
  categoria com preços, montar pedido com quantidades e observações,
  enviar, confirmação, chamar garçom e pedir a conta (com espera de 20s
  entre chamados). Mobile-first.
- **Tempo real** — SSE por estabelecimento nas telas PDV, KDS, Salão e
  Caixa: ticket via `POST /events/ticket`, `EventSource`, recarregamento
  com debounce, reconexão com ticket novo e backoff, polling de 15s
  enquanto estiver fora, indicador "Tempo real/Reconectando…" e toast
  para `alert.call_waiter`/`alert.bill_requested`.

## O que tem (fase 5)

- **Dashboard no Início** — saudação, estabelecimento, papel e plano
  (com fim do trial). Dono/gerente escolhe **Hoje / 7 dias / 30 dias**;
  caixa vê só Hoje (os outros períodos ficam desabilitados com a
  explicação); garçom/cozinha veem uma home simplificada de atalhos,
  sem chamar o dashboard (a API responderia 403). Cards: vendas do
  período com variação % vs. anterior, comandas fechadas, ticket médio,
  comandas abertas agora + valor em aberto, mesas ocupadas/total e
  caixa aberto com o esperado (cards de abertas/mesas/caixa levam às
  telas). Gráfico de barras em CSS próprio (por hora hoje, por dia em
  7/30d) com eixo máx/0, tooltip por barra e rótulos espaçados; top 5
  produtos, vendas por forma de pagamento (com %) e cozinha/bar
  (itens por status em cada praça + tempo médio de preparo). Atualiza
  ao vivo pelo SSE existente (debounce + polling de reserva + toasts de
  alerta) e tem botão **Atualizar**; erro de atualização mantém os
  últimos números com aviso, período sem vendas mostra mensagem
  amigável e gráfico zerado. O fuso do navegador vai como `tz` para
  "hoje" bater com o relógio local.
- **Estabelecimento suspenso** — se o tenant ativo vier `suspended` no
  `/me` ou qualquer rota responder `403 TENANT_SUSPENDED` (detectado no
  cliente HTTP), o shell troca as telas por um aviso claro
  ("estabelecimento suspenso, fale com o suporte"), com **Verificar de
  novo** (relê o `/me`), troca de estabelecimento e sair. O seletor e a
  tela de escolha marcam quem está suspenso e o plano de cada um.
- **Admin da plataforma** — item **Admin** (selo "Plataforma") só para
  `platformRole === "admin"`; alcançável também sem estabelecimento
  próprio e com o tenant ativo suspenso (para reativar). Overview
  (estabelecimentos total/ativos/suspensos, por plano, usuários,
  comandas e volume hoje/30d), tabela com busca (debounce), filtros de
  status/plano e paginação; clicar abre o detalhe (dono, criação,
  equipe/mesas, vendas 30d, última atividade, lista de membros) com
  **suspender** (com confirmação) / reativar e troca de plano + data de
  fim do trial. Mexer no tenant em que você está reflete no shell na
  hora.
- **Equipe: convite por link** — dono/gerente gera convite
  (e-mail + papel) e recebe o link copiável `{origem}/convite/:token`
  (o token só aparece na criação), com lista de pendentes (validade,
  selo de vencido) e revogar com confirmação. O adicionar membro por
  e-mail de quem já tem conta continua igual.
- **Senha** — "Esqueci minha senha" no login leva ao formulário de
  e-mail com mensagem genérica de sucesso (não revela se a conta
  existe). A página pública `/redefinir-senha/:token` pede senha nova
  + confirmação e leva ao login; token inválido/vencido mostra aviso
  amigável. O formato que a API monta no e-mail,
  `/reset-password?token=...`, abre a mesma página.
- **Convite público** — `/convite/:token` mostra estabelecimento,
  papel, e-mail e validade. Logado com o mesmo e-mail: botão aceitar
  entra no tenant. Deslogado: login/cadastro embutido com o e-mail do
  convite travado, aceitando sem sair da página (o cadastro cria conta
  + um estabelecimento próprio, como sempre, e o convite é aceito em
  seguida). E-mail divergente mostra aviso com "sair e entrar com
  outro e-mail". Link inválido/vencido/revogado: mensagem amigável
  (a API responde 404 genérico).

## O que tem (fase 6 — visual acolhedor + customização)

- **Design system próprio** (`src/styles.css`) — tokens CSS, tema claro
  creme e escuro quente (`data-theme`), 8 cores de acento do tenant
  (`data-accent`: verde, oliva, terracota, âmbar, azul, roxo, rosa,
  grafite) tingindo interface e cardápio QR, densidade
  confortável/compacta (`data-density`), raios generosos, sombras
  quentes, ícones SVG próprios (`src/icons.tsx`, sem emoji), logo
  olho+check redesenhado, skeleton loading, estados vazios ilustrados,
  toasts com ícone, modais/drawer animados e microinterações
  (transição de página, contadores e gráfico animados, check de sucesso
  ao fechar comanda/Pix/pedido QR, pulso em mesa pedindo conta, sombra
  ao arrastar mesa) respeitando `prefers-reduced-motion`. Contraste AA
  nos dois temas e nos 8 acentos; alvos ≥44px nas telas operacionais
  mesmo na densidade compacta.
- **Navegação** — sidebar agrupada (Operação: Início/PDV/KDS/Caixa;
  Gestão: Catálogo/Salão/Equipe/Integrações/Configurações; Plataforma:
  Admin) e recolhível (persistido em `user_preferences.sidebarCollapsed`),
  busca de telas e ações com **Ctrl+K** (teclado: setas + Enter, Esc
  fecha; atalhos documentados no menu do usuário), menu do usuário
  (nome, trocar de estabelecimento, tema claro/escuro/automático, sair)
  e barra inferior mobile refeita (Início/PDV/KDS/Caixa + folha "Mais"
  com todas as telas).
- **Configurações** (nova tela) — Aparência (cor de acento com prévia ao
  vivo, tema padrão e densidade do tenant), Estabelecimento (nome de
  exibição, logo por URL com fallback de iniciais, mensagem do cardápio
  QR), Operação (taxa de serviço padrão — usada no fechamento da
  comanda em vez dos antigos 10% fixos —, mostrar/ocultar a taxa e
  gorjeta sugerida) e Minha conta (tema e densidade pessoais). Só
  owner/manager edita as settings do tenant (`GET/PUT
  /tenants/:id/settings`); preferências pessoais via
  `GET/PUT /me/preferences`. Precedência do tema: usuário > tenant >
  sistema; aplicado sem flash (cache em `localStorage` + script inline
  no `index.html`).
- **Onboarding** — tenant sem catálogo/mesas vê checklist guiado no
  Início (categoria → produto → área → mesa → abrir caixa) com
  progresso e botão dispensar (persistido em `localStorage` por tenant;
  só dono/gerente).
- **Cardápio público QR** — usa `settings` da resposta (nome de
  exibição, cor de acento, mensagem da casa, taxa/gorjeta), navegação
  por categoria fixa no topo e check animado ao enviar o pedido.

## O que tem (câmeras e alertas)

- **Câmeras e Alertas** (Operação: sidebar, folha "Mais" no celular e
  Ctrl+K) — central de alertas ao vivo (ativos primeiro, por severidade
  e tempo, com ícone + rótulo por severidade, tempo decorrido ao vivo,
  reconhecer, silenciar por 15/30/60min, resolver e histórico de
  resolvidos), ocupação por mesa em tempo real (pessoas detectadas,
  confiança, origem **edge** ou **simulado** marcada) e resumo no topo.
  Atualiza pelo SSE (`alert.created`/`alert.updated`,
  `occupancy.updated`, `camera.updated`, com polling de reserva);
  `alert.created` de severidade atenção/crítico vira toast em qualquer
  tela (informativo não, sem repetir o mesmo alerta).
- **Badge e indicadores** — o item de menu mostra a contagem de alertas
  ativos (no celular, o badge vai no "Mais"), a mesa com alerta em
  aberto ganha ícone/pulso no mapa e selo na lista do PDV (respeita
  `prefers-reduced-motion`) e o dashboard ganha o card clicável de
  alertas ativos + ocupação atual (mesas com gente/total e pessoas);
  garçom/cozinha ganham o atalho na home simplificada.
- **Câmeras** — lista com status online/offline/sem sinal e último
  heartbeat; cadastrar/editar/excluir (nome, área, host+caminho RTSP ou
  URL RTSP, `secretRef` opcional) só para dono/gerente, demais leem.
  URL com senha embutida é recusada na tela (a senha nem trafega) e o
  erro da API aparece no formulário; aviso de privacidade/LGPD na tela
  e no cadastro — a credencial fica só no agente edge, referenciada
  pelo `secretRef`.
- **Editor de zonas** — sobre salão genérico desenhado (SVG) ou URL de
  snapshot informada na hora (não é salva nem enviada à API): clicar
  adiciona vértices, fechar polígono, vincular a uma mesa, arrastar
  vértices (mouse/toque; teclado com setas nos vértices focados),
  listar/editar/excluir zonas por câmera. Coordenadas normalizadas
  0–1. Só dono/gerente altera.
- **Agente edge** — parear por nome gera o token mostrado **uma única
  vez**, com copiar e instruções curtas de instalação/variáveis
  (`OLHO_CERTO_API_URL`, `OLHO_CERTO_EDGE_TOKEN`); lista com último
  visto/versão e revogar com confirmação (dono/gerente).
- **Regras de alerta** — os 7 tipos (mesa vaga, esperando atendimento,
  esperando pedido, mesa ociosa, conta pedida sem pagamento, câmera
  offline, salão cheio): ligar/desligar, limiar em minutos (percentual
  no salão cheio), severidade e salvar (dono/gerente; demais leem).
- **Simulador sandbox** — claramente marcado como dados simulados:
  ocupar mesa com N pessoas/liberar e derrubar/religar câmera para
  demonstrar sem hardware (dono/gerente). Reconhecer/resolver alerta é
  da equipe toda.

## O que tem (fase 6 — delivery, estoque e financeiro)

- **Delivery** (Operação, com badge de pedidos ativos no menu e toast de
  pedido novo em qualquer tela) — kanban Recebido → Aceito → Preparando
  → Pronto → Saiu para entrega → Entregue, com selo do canal
  (iFood/99Food/WhatsApp/próprio), selo **sandbox** em pedido simulado,
  cliente, telefone, endereço, itens, taxa, total, forma de pagamento,
  tempo decorrido com destaque de atraso (âmbar/vermelho), aceitar/
  recusar (com motivo), avançar, cancelar, atribuir entregador e
  imprimir comanda (fila de impressão do balcão). Filtro por canal e
  lista de recusados/cancelados. Atualiza via SSE `delivery.updated`
  com polling de reserva. Aba **Canais**: ligar/desligar, aceite
  automático e taxa % por canal; no delivery próprio, taxa padrão,
  pedido mínimo, taxa por bairro, horário, tempo estimado e retirada;
  **simulador sandbox** de pedidos iFood/99Food/WhatsApp e **link
  público** do delivery próprio (gerar/rotacionar — token mostrado uma
  vez, copiar/abrir). Abas de **Entregadores** (CRUD com ativar/
  desativar) e **Clientes** (busca, pedidos e total gasto). Só
  dono/gerente altera canais, simulador e entregadores.
- **Delivery próprio público** — `/delivery/:token` sem login,
  mobile-first, com nome/cor do tenant: taxa e pedido mínimo exibidos,
  cardápio por categoria, carrinho com observações, entrega (taxa por
  bairro) ou retirada, nome/telefone/endereço validados, mínimo
  validado na tela e envio que cai no kanban; acompanhamento ao vivo
  pelo código (polling de 10s, passos do pedido), retomável ao recarregar
  e também em `/acompanhar/:codigo`. Loja fechada/fora do horário mostra
  aviso e bloqueia o envio.
- **Estoque** (Gestão, só dono/gerente; demais veem "restrito") — KPIs
  (insumos, estoque baixo clicável, valor em estoque, CMV do período
  Hoje/7d/30d com % da receita), tabela de insumos com saldo, mínimo,
  custo/unidade, valor e alerta visual de baixo/zerado, busca e filtro
  de alerta; criar/editar/excluir insumo (unidade, custo, mínimo, saldo
  inicial); **entrada** de mercadoria (com custo da compra), **ajuste**
  de inventário (saldo contado) e **perda** com motivo; **ficha
  técnica** por produto (insumos + quantidades, CMV do produto, % do
  preço e margem bruta, com alerta de margem negativa); movimentações
  recentes e CMV por produto.
- **Financeiro** (Gestão, só dono/gerente) — período Hoje/7d/30d, cards
  de receita, CMV, despesas (com taxas de canal) e resultado com
  margem; **DRE simplificado** linha a linha; **fluxo de caixa** em
  barras CSS entradas × saídas por dia; **vendas por canal** com taxa
  estimada e líquido; **contas vencendo/vencidas** com marcar
  pago/recebido; lançamentos manuais de receita/despesa (categoria com
  sugestões, vencimento, já pago ou em aberto, editar/excluir) e
  **exportar CSV** do período (download autenticado com refresh).
- **Navegação** — Delivery entra na barra inferior mobile
  (Início/PDV/Delivery/KDS/Caixa + "Mais"); Estoque e Financeiro ficam
  na folha "Mais" e na sidebar em Gestão; tudo no Ctrl+K. Ícones SVG
  novos (delivery, caixa/estoque, carteira, pin, telefone, download,
  tendência, calendário) no mesmo traço.


## Estrutura

```
index.html          entrada (título, favicon olho+check)
src/main.tsx        bootstrap React + rotas públicas /menu/:token,
                    /delivery/:token, /acompanhar/:codigo,
                    /convite/:token, /redefinir-senha/:token
                    (+ /reset-password?token= do e-mail da API)
src/App.tsx         shell autenticado (sidebar agrupada/recolhível,
                    menus, barra mobile), troca de estabelecimento
src/CommandPalette.tsx  busca Ctrl+K + diálogo de atalhos
src/theme.tsx       aparência: tema/densidade/acento (settings do
                    tenant + preferências), cache anti-flash
src/icons.tsx       ícones SVG próprios (traço arredondado)
src/auth.tsx        sessão (login/cadastro/logout, tenant ativo,
                    platformRole/plano/status, tenant suspenso)
src/api.ts          cliente HTTP + refresh automático no 401 (+ details)
src/resources.ts    chamadas tipadas (catálogo/salão/equipe/comandas/KDS/
                    caixa/QR/cardápio público/ticket SSE/dashboard/
                    admin/convites/senha/settings/preferences/câmeras/
                    zonas/regras/alertas/ocupação/edge/simulador)
src/offline/        fila offline (queue-core puro + IndexedDB + motor
                    de sincronização + indicador/painel), public/sw.js
                    e manifest do PWA
src/delivery-context.tsx  pedidos de delivery no shell: badge do menu
                    e toast de pedido novo (delivery.updated)
src/alerts-context.tsx  alertas em aberto no shell: badge do menu,
                    indicador do PDV, card do dashboard e toasts de
                    alert.created (atenção/crítico, sem duplicar)
src/realtime.ts     hook SSE por tenant (reconexão + polling de reserva)
src/types.ts        tipos e rótulos do contrato da API
src/lib.ts          formatação (R$ <-> centavos, tempos decorridos)
src/components.tsx  logo, modal/drawer, confirmação, toast, estados de
                    lista, skeleton, check animado, contador animado
src/pages/          AuthPage (+ AuthForm embutível), HomePage (dashboard
                    + onboarding), SettingsPage, AdminPage,
                    PublicAuthPages (convite/redefinir senha),
                    PdvPage, OrderModal, KdsPage, CatalogPage, SalonPage,
                    TableQrModal, CashPage, TeamPage, PublicMenuPage,
                    IntegrationsPage, CamerasPage (alertas/ocupação/
                    câmeras/zonas/edge/regras/simulador),
                    DeliveryPage (kanban/canais/entregadores/clientes),
                    PublicDeliveryPage (delivery próprio + acompanhamento),
                    StockPage (insumos/ficha técnica/movimentações),
                    FinancialPage (DRE/fluxo/canais/contas/CSV)
src/styles.css      identidade visual completa (CSS próprio)
```

## Limitações conhecidas

- Sem roteador: a navegação interna é por estado (recarregar volta ao
  Início — ou ao KDS, para cozinha — mantendo sessão e estabelecimento).
  As URLs de verdade são as públicas com token: `/menu/:token`,
  `/delivery/:token`, `/acompanhar/:codigo`, `/convite/:token`,
  `/redefinir-senha/:token` e
  `/reset-password?token=...`; ao hospedar, o servidor precisa devolver
  o `index.html` para esses caminhos (fallback de SPA), senão QR,
  convite e link de senha abrem 404.
- **PWA/offline-first** — manifest instalável + service worker (só
  shell; nunca API/token), cache de leitura por tenant e fila local
  em IndexedDB p/ abrir comanda mesa/balcão, lançar item, pedir conta
  e fechar em dinheiro/manual sem conexão, com indicador/painel de
  sincronização e conflito visível p/ revisão. Instalação e reabrir
  offline exigem contexto seguro (HTTPS/localhost); em http na rede
  local a fila funciona com a aba aberta. Detalhes e limites em
  [`../../docs/offline-pwa.md`](../../docs/offline-pwa.md).
- A URL de snapshot do editor de zonas é só para desenhar por cima na
  sessão: não é salva nem enviada à API, e precisa estar acessível do
  navegador de quem desenha. Sem snapshot, o salão desenhado serve de
  referência aproximada.

- **Integrações** (fase 4, sandbox) — cards Pix/TEF/Fiscal/Impressoras por
  praça com avisos de modo simulado; só owner/manager edita. Fila de
  impressão com reimprimir e marcar impresso/falho (simulação do agente
  local). No fechamento da comanda: gerar Pix (QR + copia-e-cola, status
  ao vivo, simular pagamento), cartão via TEF simulado com NSU/autorização,
  estorno; após fechar, emitir NFC-e simulada, ver DANFE e imprimir
  conta/comanda de praça. Catálogo ganha NCM/CFOP/CSOSN opcionais.
