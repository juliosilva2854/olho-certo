# Referências de UX — direção visual do Olho Certo

Pesquisa feita em 22/12/2026 para registrar **o que adotamos e por quê**
antes de customizar a interface. Referência aqui é padrão de interação
e linguagem visual genérica (densidade, raio, sombra, hierarquia) —
**não copiamos marca, logo, asset, ilustração, fonte proprietária nem
paleta identificável de ninguém**. Nomes citados são só as fontes
estudadas.

## Direção já decidida pelo dono (não reabrir sem ele)

- Visual **acolhedor e suave**: fundo creme/off-white quente,
  superfícies brancas, grafite suave (nunca preto puro sobre branco
  puro), verde "certo" como acento, logo olho+check.
- Tema escuro também acolhedor (grafite quente, não preto-azulado de
  ferramenta de desenvolvedor).
- Raios generosos, sombras difusas e baixas, microinterações gentis.
- Customizável por estabelecimento e por usuário — é o que a API de
  configurações entrega (`tenant_settings`/`user_preferences`,
  migration `0007`): cor de acento de paleta fechada, tema, densidade,
  nome/logo exibidos, taxa de serviço e mensagem do QR.

## O que a pesquisa mostrou

### SaaS acolhedor (Linear, Stripe, Notion e o "campo editorial")

- O mercado se dividiu em dois campos: o **tecno-futurista** (fundo
  quase-preto, acento saturado, precisão fria — Linear/Vercel) e o
  **editorial/quente** (creme/off-white, tons terrosos, respiro,
  movimento mínimo — Notion e afins). O segundo diferencia marcas onde
  calor e confiança são o argumento — é o nosso caso: restaurante
  familiar, não console de desenvolvedor.
- **Um acento só, usado com parcimônia**: Linear/Stripe reservam a cor
  da marca para ação primária, item ativo e foco — poucos pontos da
  tela. Neutros carregam 80–90% da interface. Isso vira regra nossa:
  o acento do tenant marca ação/estado, nunca vira fundo de tela.
- **Card × linha**: card arredondado (12–16px) com padding generoso
  para resumos/dashboard; linha compacta com divisória para listas
  repetidas. Misturar os dois sem critério é o que faz dashboard
  parecer "template de admin".
- **O conteúdo é a tela**: chrome recua (sidebar discreta, divisórias
  suaves), a comanda/mesa/cardápio é o protagonista — como a página
  do Notion é o documento.
- Off-white quente com texto grafite-quente (o Notion usa algo nessa
  linha) lê como papel e cansa menos que branco puro em turno longo;
  bordas tingidas do mesmo tom quente harmonizam melhor que cinza frio.

### PDV / food service (Toast, Square e benchmarks de POS)

- **Alvo de toque grande**: estudos de POS de restaurante convergem
  para botões de no mínimo 44–48px com espaçamento generoso — garçom
  toca andando, com a mão ocupada, sem olhar direito. Densidade
  `comfortable` é o padrão por isso; `compact` é opção de quem opera
  em tela grande/teclado, não o padrão.
- **Grade de itens por categoria**, do jeito que o garçom pensa (não
  lista alfabética), com a comanda sempre visível ao lado; status por
  cor **e** texto/ícone (novo/preparando/pronto/entregue) legível de
  relance, inclusive no KDS com tipografia grande e sinal de atraso.
- **Dashboard do dono**: venda do dia em destaque e ao vivo, ticket
  médio, comandas abertas, mesas ocupadas — os KPIs que todo
  concorrente sério mostra na home. Já temos isso na fase 5; o visual
  novo só precisa apresentá-los como cards calmos, não como parede de
  números.
- **Mapa do salão visual** (mesas como objetos, status de relance) é
  table-stakes de Toast/Square — já é o nosso Salão; a customização
  não pode quebrar a leitura de status (ver "não adotamos").

### Brasil: cardápio QR e autoatendimento (Goomer, Saipos e pares)

- O padrão que venceu aqui: **QR na mesa sem baixar app**, pedido cai
  direto no PDV/cozinha sem redigitar, chamar garçom e pedir a conta
  pelo próprio cardápio, menu atualizado em tempo real (item
  indisponível some na hora). É exatamente o fluxo que já temos; a
  lição de UX é o cliente final ver **a cara do restaurante** (nome,
  cor, mensagem de boas-vindas) e a **taxa de serviço transparente**
  antes de fechar — daí `displayName`, `accentColor`, `qrMessage`,
  `showServiceFee`, `serviceFeePercent` e `suggestedTipPercent`
  irem no payload público do menu.
- Comparativos brasileiros de 2026 mostram preço/comissão e
  integração (PDV+KDS+iFood no mesmo painel) como critério de compra;
  visual acolhedor é diferencial de retenção, não substitui operação.

## O que adotamos (e como isso vira token/regra)

1. **Superfícies quentes em camadas**: fundo creme, card branco,
   borda quente suave, sombra difusa de baixa opacidade (elevação =
   proximidade, não decoração). No escuro: grafite quente em camadas,
   nunca preto puro; acento levemente dessaturado/clareado p/ manter
   contraste sem "neon".
2. **Raio generoso e consistente**: controles ~10–12px, cards
   16–20px, modais um degrau acima; pill só para chip/status. Raio é
   parte da identidade "suave" — misturar raio pequeno de ferramenta
   fria quebra a direção.
3. **Acento único e parcimonioso**: ação primária, item ativo, foco,
   pequenos destaques. Paleta fechada de 8 acentos na API
   (`verde` padrão, `oliva`, `terracota`, `ambar`, `azul`, `roxo`,
   `rosa`, `grafite`) em vez de cor livre: garante contraste AA
   testado em claro/escuro e evita o tenant se sabotar com cor
   ilegível — padrão comum em branding multi-tenant com guardrails de
   acessibilidade (contraste mínimo, foco visível, alvo ≥44px são
   regras da plataforma, não customizáveis).
4. **Tipografia legível de balcão**: sans humanista, números tabulares
   no caixa/conta, hierarquia por peso/tamanho (não por cor), texto
   principal grafite suave e secundário quente — sem cinza frio.
5. **Microinteração gentil e rápida**: transição curta (120–200ms) em
   hover/press, confirmação visual imediata ao lançar item/chamar
   garçom (otimismo com reconciliação), nada de bounce chamativo em
   fluxo operacional. Movimento comunica estado; não enfeita.
6. **Densidade como preferência, não como tema**: `comfortable`
   (toque, salão) × `compact` (gestão, tela grande), do tenant como
   padrão e do usuário por cima — mesmo desenho de tema
   (`defaultTheme` do tenant, `theme` do usuário vence, `auto` segue
   o sistema).
7. **Status nunca só por cor**: mesa/pedido sempre com rótulo ou ícone
   junto da cor (daltonismo, tela no sol, KDS de longe). As cores de
   status do salão são semânticas da plataforma e **não** seguem o
   acento do tenant.
8. **Estados vazios e de erro acolhedores**: texto humano em PT-BR,
   próximo passo claro, ilustração simples própria se houver — erro
   de operação não pode parecer tela de sistema.

## O que não adotamos (de propósito)

- O campo tecno-futurista (preto-azulado, acento neon, vidro/blur,
  gradiente espetáculo): comunica precisão fria, o oposto do
  acolhedor; e KDS/caixa em turno longo pedem contraste calmo.
- Cor de acento livre (hex qualquer) e CSS customizado por tenant:
  quebra contraste, status e manutenção — paleta fechada resolve a
  identidade sem esse risco.
- Densidade de "console" como padrão (linhas de 32px, fonte miúda):
  ótimo p/ desenvolvedor sentado, ruim p/ garçom em pé.
- Copiar layout, ícone, ilustração ou nome de tela de concorrente:
  padrão genérico sim, expressão de marca alheia não.

## Ligação com a API (contrato já implementado)

- `GET/PUT /tenants/:tenantId/settings`: `displayName`, `logoUrl`,
  `accentColor`, `defaultTheme`, `density`, `serviceFeePercent`,
  `qrMessage`, `showServiceFee`, `suggestedTipPercent`.
- `GET/PUT /me/preferences`: `theme`, `density`, `sidebarCollapsed`
  (preferência do usuário vence o padrão do tenant).
- `GET /public/menu/:token` inclui `settings` públicas
  (`displayName`, `accentColor`, `qrMessage`, `showServiceFee`,
  `serviceFeePercent`, `suggestedTipPercent`) p/ o cardápio ter a cara
  do restaurante sem vazar configuração interna.

## Pendências honestas

- Tokens finais (hex exatos, escala de sombra/raio, fonte) são do
  agente do web, validados em tela real de caixa/KDS/celular — este
  doc fixa direção e regras, não valores.
- Contraste de cada acento precisa ser conferido nos dois temas
  antes de liberar (meta AA: 4.5:1 texto, 3:1 elementos de UI).
- Logo: hoje é só URL pública (`logoUrl`); upload/armazenamento é
  fase futura.

## Fontes consultadas (22/12/2026)

- Síntese de padrões Linear/Stripe/Notion/Vercel (modos console ×
  editorial, acento único, card × linha):
  https://www.agskills.dev/pproenca/dot-skills/web-taste?file=references%2Fweb-design-dna.md
- Arquétipos de design (Linear calmo, Stripe confiável, Notion canvas
  quente, raios/sombras por arquétipo):
  https://github.com/drayanaindra/saki-builder/blob/HEAD/config/docs/design-reference-menu.md
- Tokens de referência Notion/Linear/Stripe (off-white quente, grafite):
  https://github.com/johanolofsson72/claude/blob/HEAD/.claude/docs/design-reference-library.md
- Tendências SaaS 2026 (campo tecno-futurista × editorial/quente):
  https://agent.tinyfish.ai/research/01a19f3f-9515-7cfb-95ee-5980b06edba2
- Benchmark de UX de POS (Toast/Square/Lightspeed/TouchBistro:
  dashboard, grade de itens, KDS):
  https://github.com/vul-os/beepbite/blob/HEAD/docs/ux/competitor-benchmark.md
- Estudo de POS de restaurante (alvo ≥48px, status por cor, KDS):
  https://contra.com/p/OObqOLFs-pos-sistem-app-uxui-design
- POS do zero em 2026 (KDS por praça/tempo, alvo ≥44px, contraste):
  https://kanopylabs.com/blog/how-to-build-a-restaurant-pos-system
- Goomer × Saipos (QR/tablet na mesa, chamar garçom, conta na mesa):
  https://goomer.com.br/blog/goomer-x-saipos
- Cardápio digital integrado ao PDV (pedido sem redigitar, tempo real):
  https://goomer.com.br/blog/cardapio-digital-que-integre-saipos-delivery
- Comparativo brasileiro de cardápios digitais 2026:
  https://takeat.app/blog/melhores-cardapios-digitais-restaurante
- Guardrails de branding multi-tenant/acessibilidade (contraste AA,
  foco, alvo mínimo):
  https://www.superablelearning.com/help.php?doc=tenant-custom-styling-guide
