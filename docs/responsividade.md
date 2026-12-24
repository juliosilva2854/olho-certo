# Responsividade e fluidez — Olho Certo

Revisão completa de responsividade dos dois apps (cliente `apps/web` e
master `apps/admin`), incluindo cardápio público e delivery público,
motivada pelo relato de que a experiência não estava fluida em telas
menores. Só CSS/HTML foram tocados: `apps/web/src/styles.css`,
`apps/admin/src/styles.css`, `apps/admin/src/admin.css` e o
`index.html` dos dois apps. Nenhum `.tsx`/`.ts` e nada em
`services/api`. Tema claro/escuro, os 8 acentos e a identidade visual
não mudaram — a revisão é de layout, tamanho, ritmo e custo de pintura.

A camada nova fica no fim dos dois `styles.css` (idêntica nos dois,
para o master nunca divergir do cliente) e pode ser lida de uma vez:
procure por `Responsividade e fluidez (revisão completa`.

## Matriz de breakpoints

| Faixa | Aparelho típico | Shell | Comportamento principal |
|---|---|---|---|
| 320–374px | celular pequeno | barra inferior + topbar | paddings mínimos (12px), PDV em 2 colunas de mesas, mapa mais baixo, PIN compacto, eixo do gráfico abreviado |
| 375–599px | celular | barra inferior + topbar | KPI/resumo 2 por linha, formulários empilhados, KDS 1 coluna, delivery 1 coluna (2 a partir de 480px), modal vira folha inferior, tabelas viram cards |
| 600–899px | tablet retrato | barra inferior + topbar | formulários 2–3 colunas, KDS 3 praças lado a lado, delivery 2 colunas, tabela-card em 2 colunas, modal centrado (não folha), toast contido |
| 900–1199px | tablet paisagem / notebook pequeno | sidebar estreita (224px) | comanda em 2 colunas, delivery 3 colunas, dashboard 2 colunas a partir de 1100px |
| 1200–1599px | notebook | sidebar 240–272px | conteúdo até 1080px (largo 1360px), delivery 3 colunas (4 a partir de 1400px) |
| 1600–2559px | monitor | sidebar 288px | conteúdo 1240px (largo 1520px), KPI/gráfico/mapa maiores, delivery 4 colunas (6 a partir de 1920px), cardápio público até 760px |
| 2560px+ | ultrawide / TV | sidebar 320px | escala geral maior (`html` 20px, 22px a partir de 3400px), conteúdo largo até 2080px, KDS/dashboard reforçados p/ leitura de longe, foco de 5px p/ controle remoto |

O shell troca em **899,98px** (antes era 900px, o que deixava um
tablet paisagem de exatamente 900px com barra inferior). Espaçamentos
(`--pad-page`, `--pad-card`, `--gap`) e tipografia de títulos/KPI são
fluidos com `clamp()`, então não há salto visual entre faixas.

Orientação: paisagem com pouca altura (≤500px, celular deitado) ganha
barra inferior em linha, mapa/auth/PIN compactos e modal quase em tela
cheia. Retrato de tablet (600–899px) reduz a altura do mapa do PDV
para a lista de mesas não sumir da tela.

## O que foi corrigido, por área

### Base (todas as telas)

- **Sem scroll horizontal de 320 a 3840px**: `overflow-x: clip` em
  `html`/`body` (com fallback `hidden`; `clip` não quebra o
  `position: sticky` de sidebar/topbar/categorias), `min-width: 0` em
  filhos de flex/grid dos contêineres principais, texto comprido com
  `overflow-wrap`, selos com ellipsis, e toda grade `auto-fit` com o
  guarda `minmax(min(100%, Npx), 1fr)` — antes, uma grade de
  `minmax(250px, 1fr)` estourava qualquer contêiner mais estreito que
  250px (o caso real: `.platform-columns` com 320px estourava o
  master num celular de 320px).
- **Alturas estáveis**: páginas usam `100svh` (não muda quando a barra
  do navegador móvel recolhe); modal/folha/paleta usam `dvh` (encolhem
  com o teclado). `vh` puro foi eliminado. `scrollbar-gutter: stable`
  evita o salto de layout quando o modal trava a rolagem do body.
- **Teclado virtual não cobre a ação**: viewport com
  `interactive-widget=resizes-content` (Chrome/Android redimensiona o
  layout), ação do modal sticky (já existia), `scroll-margin` em
  campos e `scroll-padding-bottom` maior em toque, rodapé público e
  barra inferior com `safe-area-inset`.
- **Safe-area completa**: topo (notch), laterais (paisagem) e base em
  topbar, barra inferior, folha "Mais", modal, toast, cardápio
  público, auth e console master.
- **Imagens fluidas sem layout shift**: `max-width: 100%`,
  `aspect-ratio: 1` em foto de produto/QR/avatar (o markup já trazia
  `width`/`height`).
- **Container queries** onde o componente deve responder ao próprio
  espaço, não à janela: colunas do KDS, kanban de delivery, grade de
  mesas do PDV e corpo do cardápio público. Só em contêineres sem
  descendente `fixed` (containment viraria referência dele).
- **Listas longas**: `content-visibility: auto` com
  `contain-intrinsic-size: auto …` em itens, produtos públicos,
  itens da comanda, cards do KDS/delivery e ranking — o navegador
  pula a renderização fora da tela e lembra a altura real.

### Fluidez (60fps)

- `transition: all` (13 ocorrências) virou lista explícita de
  propriedades; transições de `width`/`padding` (sidebar) e de
  `width` (barra de progresso do onboarding) foram removidas — eram
  layout a cada frame.
- Pulsos de alerta/conta pedida/ao vivo animavam `box-shadow`
  (pintura); agora animam só `scale`/`opacity`. O skeleton animava
  `background-position`; agora `opacity`. Restam como exceção
  consciente o traço SVG do check de sucesso (minúsculo) e transições
  de cor/sombra no desktop (pintura, sem layout).
- **No mobile (≤899px) só `transform`/`opacity` animam**
  (`transition-property` forçado): cor e sombra trocam na hora.
- Blur de barra fixa sobre conteúdo rolando é o maior custo em
  aparelho fraco: topbar/barra inferior/categorias/rodapé caem para
  `blur(6px)` com fundo quase opaco, e backdrops de modal/paleta/
  folha perdem o blur no mobile. O visual se mantém.
- `(hover: none)`: hover não fica "grudado" após o toque.
- `prefers-reduced-motion`: reforço final desliga skeleton, flutuação,
  pulsos e rolagem suave. `forced-colors` (alto contraste do Windows)
  ganha bordas/foco próprios sem apagar a cor semântica de status.

### Toque

- `(pointer: coarse)`: **todo alvo interativo ≥ 44px**, incluindo os
  que escapavam — `chip-action`, `link-button`, toggle da sidebar,
  fechar toast, rótulo de zona, pessoa do cardápio, checkbox/switch;
  densidade compacta também sobe para controles de 48/44px em toque.
  Stepper de quantidade vai a 48px. Inputs com fonte ≥ 16px (sem zoom
  automático do iOS). `touch-action: manipulation` elimina o atraso
  de double-tap.

### Telas

- **Dashboard**: KPI 2 por linha já no celular, gráfico de barras
  encolhe até caber (30 colunas em 320px, eixo abreviado), ranking
  sem estourar com nome/preço compridos, colunas 2 a partir de
  1100px, escala maior em monitor/TV.
- **PDV**: mesas 2 por linha no celular (inclusive 320px), mapa com
  altura em `svh` e mesa da borda sem corte (largura máxima
  proporcional), comanda em 2 colunas a partir de 900px, seletor de
  produtos 2 colunas em tablet, linha de pagamento quebra no celular.
- **KDS**: 1 coluna no celular, 3 praças lado a lado de 600px em
  diante (tablet de cozinha), cards compactos via container query
  quando a coluna aperta, escala reforçada em 1920px+ e TV (item
  1,42rem, botão avançar 72px).
- **Delivery (kanban)**: sem rolagem horizontal do quadro — 1 coluna
  no celular, 2 em 480–899px, 3 em 900–1399px, 4 em 1400–1919px, 6 de
  1920px em diante.
- **Salão/mapa**: alturas por faixa e orientação, mesas menores no
  celular pequeno, legenda compacta.
- **Câmeras/zonas**: canvas 16/9 fluido, rótulo de zona com ellipsis
  e alvo de 44px em toque, token de pareamento sem largura mínima
  que estoure, regras/alertas quebrando sem vazar.
- **Tabelas** (estoque, financeiro, clientes do master): viram cards
  até 899px (antes 760px, com rolagem apertada entre 761–899px) e em
  2 colunas no tablet retrato; acima disso rolam dentro do
  `.table-wrap`, nunca na página.
- **Formulários/configurações**: 1 coluna no celular, 2–3 no tablet,
  amostras de acento 3 por linha em 320px, filtros com `flex-basis`
  fluido.
- **Auth/PIN**: hero compacto no celular e em paisagem baixa, teclado
  PIN de 56px (320px) a 88px (TV), sempre dentro da largura.
- **Cardápio público**: foto menor via container query em contêiner
  estreito, stepper vertical no celular pequeno, rodapé/total sem
  estourar, até 760px em monitor e 880px em TV.
- **Delivery público**: mesmos ajustes do cardápio + fatos/steps de
  acompanhamento sem vazamento; formulário de endereço empilha no
  celular e volta a 2 colunas no tablet.
- **Master**: topbar quebra sem espremer (usuário desce para a própria
  linha no celular), login com safe-area, KPIs/uso densos no mobile,
  colunas/planos/uso com guarda `min(100%, …)`, largura maior em
  monitor/TV.

## Como verificar

### Automatizado (sem navegador)

```sh
node scripts/auditoria-responsividade.mjs
```

Confere nos 3 CSS + 2 `index.html`: presença das 7 faixas e das
queries de orientação/ponteiro/hover/movimento/cores forçadas,
larguras fixas > 320px fora de wrapper, `minmax` sem guarda, `100vw`
cru, `vh` puro, `transition: all`/de layout, `@keyframes` fora de
transform/opacity, guardas (overflow-x, safe-area, dvh+svh, container
queries, content-visibility, foco, imagens fluidas, alvos de 44px) e
viewport correto sem bloquear zoom. Sai com código 1 se algo
regredir. Na entrega: **passando, 0 avisos** (antes da revisão eram
110 erros e 16 avisos). Builds dos dois apps limpos
(`npm run build` em `apps/web` e `apps/admin`, incluindo
`tsc --noEmit`).

### Manual (DevTools)

1. `npm run dev` nos dois apps; abra o Device Toolbar
   (Ctrl+Shift+M) e passe pelas larguras: 320, 360, 375, 390, 430,
   600, 768, 820, 900, 1024, 1280, 1366, 1440, 1600, 1920, 2560 e
   3840px, em retrato e paisagem. Em cada uma, no console:
   `document.documentElement.scrollWidth <= innerWidth` deve ser
   `true` (sem scroll horizontal da página).
2. Telas para conferir em cada faixa: dashboard, PDV (mapa e lista),
   comanda aberta, KDS, delivery, salão, câmeras (editor de zonas),
   estoque/financeiro (tabelas), configurações, login/PIN, cardápio
   público (link QR), delivery público e master (login + painel).
3. Fluidez: Performance → CPU throttling 4x; role listas longas
   (catálogo, cardápio, KDS cheio) e abra/feche modal e folha "Mais"
   — sem engasgo nem salto de layout.
4. Teclado: num celular real (ou emulação), foque campos no fim de
   formulários, na comanda e no checkout público — a ação principal
   continua visível/acima do teclado.
5. Emulações: Rendering → `prefers-reduced-motion`, `forced-colors`,
   e Sensors → safe-area (notch) em retrato e paisagem.
6. TV: abra KDS e dashboard num navegador de TV (ou janela de
   2560×1440/3840×2160) a 100% de zoom e navegue só com Tab/controle
   remoto — foco bem visível e texto legível de longe.

## Limitações honestas

- **Sem screenshot real**: este ambiente não tem navegador headless,
  então a verificação foi auditoria estática + builds + leitura de
  cascata. Os números de coluna/largura foram conferidos por cálculo,
  não por pixel renderizado. O roteiro manual acima é a confirmação
  final, principalmente em 320px, tablet de cozinha e TV.
- **TV é detectada pela largura CSS**, não pelo tamanho físico nem
  por `min-resolution` (um notebook retina de 1920px CSS já vem
  escalado pelo sistema; escalar de novo quebraria o notebook). Uma
  TV cujo navegador reporte 1920px CSS recebe o layout de monitor —
  ajuste o zoom do navegador da TV se precisar da escala maior.
- `interactive-widget=resizes-content` só o Chrome/Android honra; no
  iOS a mitigação é `dvh` + ação sticky + `scroll-margin`, que já
  estavam/ficaram no lugar, mas o comportamento exato depende do
  Safari do aparelho.
- Container queries e `content-visibility` pedem navegador moderno;
  nos antigos valem as media queries (layout correto, só sem o
  refinamento por componente e sem pular renderização fora da tela).
  `content-visibility` também pode afetar "localizar na página" em
  listas muito longas até o item ser renderizado.
- Tabela-card depende de `data-label` em cada `<td>` (todas as
  tabelas atuais têm). Tabela nova sem `data-label` mostra o card sem
  rótulos — manter o padrão ao criar tabelas.
- Editor de zonas em celular retrato continua apertado (canvas 16/9
  fica baixo e os vértices de 44px se aproximam): o caminho é girar
  para paisagem, onde ele fica confortável. Sem mudança de markup
  não dá para melhorar mais que isso.
- Mesas do mapa muito perto da borda não são mais cortadas, mas
  podem encostar na vizinha em telas estreitas — a posição é dado do
  salão; o CSS só limita o tamanho.
- Sugestões que exigiriam markup (fora do escopo, não feitas):
  barra de progresso do onboarding via variável CSS
  (`--progress`) para animar com `transform: scaleX`; modal de
  atalhos do Ctrl+K usa `style` inline de padding que desencontra
  6px da ação sticky no celular; fotos de produto poderiam ter
  `srcset` para não baixar imagem grande no celular.
- Os dois `styles.css` duplicam quase tudo (o master copia o do
  cliente): ~127–132 kB de CSS por app (gzip ~24 kB). Extrair uma
  base compartilhada é a maior economia futura, mas mexe em import
  (`.tsx`), fora deste escopo.
