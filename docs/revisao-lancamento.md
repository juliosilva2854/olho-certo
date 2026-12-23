# Revisão de lançamento — Olho Certo

Revisão completa de QA feita em 23/12/2026, depois do cardápio
interativo coletivo/individual (migration 0011). Escopo: todas as
rotas da API (176) e telas do web, incluindo os públicos (cardápio QR
coletivo/individual/ambos, delivery próprio, convite, redefinir senha
e tracking), layout/temas/acentos, mobile 360–430px, performance,
acessibilidade e smoke ponta a ponta em MemoryStore **e** PostgreSQL
temporário com migrations 0001–0011 do zero.

> Limite honesto da revisão visual: não havia navegador headless no
> ambiente, então layout/mobile foram revisados por código e CSS
> (regras, breakpoints, alvos, overflow) + testes/smoke HTTP — sem
> screenshot. Antes de abrir para cliente pagante, vale uma passada
> manual num celular real (Android e iPhone) nas telas públicas.

## Resultado em números

| | Antes | Depois |
|---|---|---|
| Testes da API | 96/96 | **104/104** (96 antigos + 8 de regressão novos) |
| Testes camera-edge | 27 | 27/27 (sem alteração) |
| Build web | chunk único 683,35 kB (gzip 189,50 kB) **com aviso >500 kB** | inicial **347,01 kB** (gzip 105,75 kB), telas sob demanda, **sem aviso** |
| Smoke MemoryStore | — | 12 etapas OK |
| Smoke PostgreSQL (migrations 0001–0011 do zero) | pendente da revisão anterior | **12 etapas OK** (achou e corrigiu 1 bug que só existia no Pg) |

Chunks por rota (exemplos): PDV 57,16 kB · Câmeras 45,52 kB ·
Admin 29,96 kB · Delivery 28,65 kB · Cardápio público 21,00 kB ·
Delivery público 20,32 kB · KDS 3,65 kB. O cliente que escaneia o QR
não baixa mais o PDV inteiro; a equipe não baixa o cardápio público
no login.

## Checklist do que foi verificado

### Rotas, telas e fluxos
- [x] Todas as áreas autenticadas: início/dashboard, PDV, KDS, salão,
  catálogo, caixa, delivery, estoque, financeiro, câmeras/alertas,
  integrações, equipe, configurações e painel do vendedor (admin).
- [x] Públicos: cardápio QR nos modos coletivo, individual e ambos;
  delivery próprio + tracking; convite; redefinir senha; link antigo
  de acompanhamento (explica em vez de quebrar); rota desconhecida
  agora mostra "Página não encontrada" em vez de cair no app.
- [x] Botões sem ação, links quebrados e rotas órfãs caçados tela a
  tela (achados abaixo).
- [x] Estados impossíveis/presos: sessão de participante morta,
  comanda encerrada, polling de tracking já finalizado, toast de
  erro que sumia rápido demais.
- [x] Textos em português, plurais ("1 mesas livres", "fatura(s)"),
  "sandbox" virando "ambiente de teste" no que o usuário lê.
- [x] R$, % e datas: percentual sempre `7,5%` (não `7.5%`); datas e
  horas no fuso da casa (`America/Sao_Paulo`), não no do aparelho;
  data pura não volta um dia; "hoje" do dashboard/financeiro é o dia
  da casa.
- [x] Permissões por papel (dono/gerente/caixa/garçom/cozinha/admin
  da plataforma) conferidas na API e alinhadas no web — a tela não
  mostra mais ação que a API vai recusar com 403.
- [x] Gate de plano em todas as rotas do recurso (alertas e folha de
  QR estavam fora).
- [x] Produção não aceita pagamento simulado nem segredo sandbox
  conhecido (ver correções).

### Layout, temas e acentos
- [x] Espaçamento/grids/cards/modais/sidebar/headers revisados por
  código; overflow com nome de produto/cliente/loja enorme, e-mail
  longo e número grande (`min-width: 0` + `overflow-wrap: anywhere`).
- [x] Listas vazias e cheias (empty states existentes conferidos).
- [x] Tema claro e escuro; os 8 acentos com contraste calculado nos
  dois temas (tinta sobre acento, texto de acento sobre
  superfície/fundo) — passaram AA, com 1 correção no `--faint`
  escuro (4,14:1 → 4,67:1 sobre a superfície mais clara).
- [x] Tabelas (clientes do admin, canais e lançamentos do financeiro,
  insumos do estoque) viram cards no mobile, com rótulo por célula.

### Mobile (360–430px)
- [x] Barra inferior e folha "Mais" (Esc fecha, foco preso e volta).
- [x] Modais viram folhas com safe-area; ação principal do modal
  fixa no rodapé da folha (teclado não esconde o botão).
- [x] Alvos de toque ≥44px em telas pequenas/toque (ícones, chips,
  botões pequenos, stepper, fechar toast, links).
- [x] Inputs ≥16px no mobile (sem zoom automático do iOS).
- [x] PDV abre em lista no celular (mapa continua a um toque); KDS e
  delivery operáveis; cardápio público com busca, foto e tema
  próprio; sem scroll horizontal (tabelas-card + overflow tratado).
- [x] `scroll-padding` para barra inferior/footer não cobrirem o
  campo focado.

### Performance percebida
- [x] Code-splitting por rota (lazy) nas telas autenticadas pesadas
  e nas públicas; login continua eager por ser a primeira tela.
- [x] Imagens com `loading="lazy"`/`decoding="async"` (foto de
  produto, logo, prévia do catálogo, grade de QRs, snapshot de
  câmera, QR do Pix). A folha de impressão de QRs ficou sem lazy de
  propósito (imprimir não pode esperar imagem preguiçosa).
- [x] Build sem aviso de chunk (números acima).

### Acessibilidade
- [x] Foco visível existente conferido; diálogos com Esc (fecha só
  o do topo), Tab preso, foco entra ao abrir e volta ao fechar,
  scroll do fundo travado — inclusive paleta de comandos, atalhos e
  folha mobile, que não faziam isso direito.
- [x] `aria-label` em botões só de ícone; `aria-pressed` em chips e
  segmentados; botões repetidos do KDS dizem item e mesa; tabelas
  com `scope="col"` e nome acessível.
- [x] Toast de erro com `role="alert"` e tempo maior de leitura.
- [x] Contraste AA nos dois temas (ver acima).
- [x] Teclado nos fluxos principais: login (com mostrar/ocultar
  senha acessível), PDV, cardápio público e modais.

### Smoke ponta a ponta (MemoryStore e PostgreSQL)
12 etapas nos dois stores, contra migrations 0001–0011 aplicadas do
zero no Postgres temporário: cadastro/login → catálogo/mesa/QR →
coletivo (2 pessoas, 1 comanda) → KDS até entregue → conta + Pix
simulado → individual (comandas separadas) → PDV balcão + caixa →
delivery próprio + tracking → estoque + financeiro → convite +
esqueci minha senha → painel do vendedor.

## Correções feitas (por categoria, com arquivo)

### Bloqueantes de lançamento
1. **Delivery público quebrava só no PostgreSQL** (500
   `inconsistent types deduced for parameter $20`): o insert reusava
   o parâmetro de data em contextos de tipos diferentes. Cast
   `::timestamptz` em todos os usos.
   `services/api/src/pg-store.ts`
2. **CORS bloqueava o cardápio no celular cross-origin**: faltava
   `X-Participant-Token` nos headers permitidos do preflight —
   sessão, pedidos, conta e Pix do participante falhariam no
   navegador. `services/api/src/app.ts`
3. **Produção aceitava pagamento "de mentira"**: em
   `NODE_ENV=production`, `simulate-pay` (público e equipe) e o TEF
   simulado agora respondem 403 `simulated_disabled` — ninguém fecha
   conta como se tivesse pago sem provedor real.
   `services/api/src/app.ts`
4. **Produção aceitava segredo sandbox conhecido nos webhooks**
   (Pix, cobrança e delivery): sem segredo real configurado, 503
   `webhook_not_configured` com mensagem clara.
   `services/api/src/app.ts`
5. **`ALLOW_MEMORY_STORE=1` em produção** agora falha na subida
   exigindo `DATABASE_URL` (dados em memória somem no restart).
   `services/api/src/server.ts`

### Segurança e permissões
6. Headers em toda resposta: `nosniff`, `X-Frame-Options: DENY`,
   `Referrer-Policy: no-referrer`, `Cache-Control: no-store`.
   `services/api/src/app.ts`
7. Gate de plano completado: `alerts` entra no recurso câmeras e
   `tables/qr-print` no recurso QR (o índice do segmento do
   qr-print estava errado — o teste de regressão pegou).
   `services/api/src/app.ts`
8. `GET cash/current` exige papel de caixa: garçom/cozinha não veem
   saldo e resumo do caixa pela API. `services/api/src/app.ts`
9. Web alinhado à API: cozinha em leitura no PDV/comanda, "fechar
   mesa inteira" só para quem opera caixa, delivery restrito para
   cozinha (sem polling 403 do badge), aba de canais só para
   dono/gerente, estoque em leitura para caixa/cozinha (escrita e
   CMV só dono/gerente), navegação marcando o que é restrito por
   papel, e "Sair do estabelecimento" para a própria pessoa.
   `apps/web/src/App.tsx`, `delivery-context.tsx`,
   `pages/PdvPage.tsx`, `pages/OrderModal.tsx`,
   `pages/DeliveryPage.tsx`, `pages/StockPage.tsx`,
   `pages/TeamPage.tsx`

### Fluxos públicos (vitrine)
10. Cardápio QR: voltar para a comanda sem piscar o formulário de
    entrada (não duplica comanda individual), sessão inválida limpa
    o token em vez de travar, resumo do pedido some sozinho, botão
    "Copiar código Pix" com retorno, texto certo para produto
    desabilitado. `apps/web/src/pages/PublicMenuPage.tsx`
11. Delivery público: foto do produto (a API passou a expor
    `imageUrl`), logo da loja, tema claro/escuro próprio, busca no
    cardápio, categoria "Outros" na navegação, bairro "Outro" pede o
    nome real (antes mandava o literal "Outro" para a loja),
    telefone validado, campo de troco no dinheiro, limites de
    tamanho iguais aos da API, tracking para de consultar quando
    entregue/cancelado ou com a aba oculta, copiar link com retorno.
    `apps/web/src/pages/PublicDeliveryPage.tsx`, `types.ts`,
    `resources.ts`, `services/api/src/app.ts`

### Formatação, textos e detalhes
12. Fuso da casa em datas/horas/"hoje", data pura sem voltar um dia,
    `formatPercent` (`7,5%`) em taxa de serviço, gorjeta, churn,
    confiança da câmera, taxa por canal e CMV/margem.
    `apps/web/src/lib.ts`, `resources.ts`, páginas citadas.
13. Plurais corretos (admin, PDV, configurações), mensagens de papel
    em português na API ("dono ou gerente"), "ambiente de teste" no
    lugar de "sandbox" nos textos visíveis, hero do login
    atualizado (a câmera já existe), prévia de aparência sem botões
    mortos focáveis. `apps/web/src/pages/*.tsx`,
    `services/api/src/app.ts`

### Mobile, layout e acessibilidade
14. Code-splitting por rota + página 404.
    `apps/web/src/App.tsx`, `main.tsx`
15. Diálogos com Esc em pilha, foco preso e retorno de foco; toast
    de erro mais legível. `apps/web/src/components.tsx`,
    `CommandPalette.tsx`
16. CSS: tabelas virando cards, alvos ≥44px, inputs ≥16px, ação do
    modal fixa, `scroll-padding`, overflow de texto longo,
    `--faint` escuro com AA, mostrar/ocultar senha.
    `apps/web/src/styles.css` (+ `data-label` nas 4 tabelas em
    `AdminPage.tsx`, `FinancialPage.tsx`, `StockPage.tsx`)

### Testes
17. `services/api/test/revisao-lancamento.test.ts` — 8 regressões:
    preflight com `X-Participant-Token`, headers de segurança,
    caixa por papel, gate de plano (alertas/QR), produção sem
    pagamento simulado, produção sem segredo sandbox, foto no
    delivery público e mensagens em português. README atualizado
    para 104 testes.

## O que resta para lançar de verdade (nada disso foi feito aqui)

Honesto: o sistema está pronto para **demonstrar e pilotar com
acompanhamento**. Para cobrar de cliente de verdade, falta o mundo
externo:

### Infraestrutura
- [ ] Hospedagem: onde API + web + PostgreSQL vão rodar, processo de
  deploy, HTTPS e reverse proxy (o web precisa saber a URL pública
  da API; a API precisa de `CORS_ORIGINS` e `APP_BASE_URL` reais).
- [ ] Domínio e DNS (ex.: o `olhocerto.com.br` visto disponível em
  22/12/2026 **não** foi registrado) e decisão de subdomínios
  (app/api).
- [ ] Segredos reais em produção: `JWT_SECRET` forte,
  `PIX_WEBHOOK_SECRET`, `BILLING_WEBHOOK_SECRET`,
  `DELIVERY_WEBHOOK_SECRET`, rotação e onde ficam guardados.
- [ ] Backup do PostgreSQL com **restore testado**, rotina de
  migrations em produção e plano de rollback.
- [ ] Monitoramento: logs centralizados, alerta de erro/uptime,
  healthcheck vigiado; se escalar para mais de uma instância,
  rate-limit e eventos em tempo real precisam sair da memória do
  processo (ex.: Redis/fila).

### Provedores reais (hoje tudo é adaptador simulado)
- [ ] Pix real via PSP (conta, webhook assinado, conciliação) e/ou
  TEF com adquirente — sem isso, em produção o fechamento por Pix/
  cartão fica desligado de propósito (correção nº 3).
- [ ] Fiscal: NFC-e/NF-e/SAT com certificado A1, CSC e SEFAZ do
  estado — hoje nenhuma nota tem valor fiscal.
- [ ] Delivery: contratos e homologação iFood/99Food, WhatsApp
  oficial; hoje os canais são ambiente de teste.
- [ ] E-mail transacional real (convite e recuperação de senha hoje
  caem no adaptador de log/dev fora de produção configurada).
- [ ] Hardware real: impressora/agente local, câmera e edge em
  loja de verdade (o camera-edge tem testes, não validação em
  campo).

### Jurídico e produto
- [ ] LGPD: base legal, política de privacidade e termos, retenção
  e exclusão de dados, direitos do titular, subprocessadores/DPA;
  câmera sem reconhecimento facial precisa estar dito e garantido.
- [ ] Nome/marca: busca formal no INPI (classes 9/42) — "Olho Certo"
  continua nome de trabalho.
- [ ] Cobrança da assinatura com meio de pagamento real (hoje a
  régua é simulada) e suporte/atendimento ao cliente piloto.
- [ ] Passada manual em celular real (Android/iPhone) e, se
  possível, um piloto acompanhado numa loja antes de abrir geral.
