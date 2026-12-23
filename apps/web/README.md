# Olho Certo — Web

Front de produção do Olho Certo (React + Vite + TypeScript, CSS próprio,
sem biblioteca de UI). Identidade: grafite profundo + verde "certo" +
branco, logo olho com check, tagline *"Seu salão, no olho certo."*
Arquitetura geral em [`../../docs/arquitetura.md`](../../docs/arquitetura.md).

## Rodar local

Pré-requisitos: Node 24+ e a API rodando (`services/api`, porta 3333).

```bash
cd apps/web
npm install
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
- **Início** — resumo com contagens (categorias, produtos, áreas, mesas)
  e mesas por status.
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
  Fechamento: desconto em % ou R$, taxa de serviço (padrão 10%,
  editável), divisão por N com valor por pessoa, pagamentos múltiplos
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

## Estrutura

```
index.html          entrada (título, favicon olho+check)
src/main.tsx        bootstrap React + rota pública /menu/:token
src/App.tsx         shell autenticado, navegação, troca de estabelecimento
src/auth.tsx        sessão (login/cadastro/logout, tenant ativo)
src/api.ts          cliente HTTP + refresh automático no 401 (+ details)
src/resources.ts    chamadas tipadas (catálogo/salão/equipe/comandas/KDS/
                    caixa/QR/cardápio público/ticket SSE)
src/realtime.ts     hook SSE por tenant (reconexão + polling de reserva)
src/types.ts        tipos e rótulos do contrato da API
src/lib.ts          formatação (R$ <-> centavos, tempos decorridos)
src/components.tsx  logo, modal, confirmação, toast, estados de lista
src/pages/          AuthPage, HomePage, PdvPage, OrderModal, KdsPage,
                    CatalogPage, SalonPage, TableQrModal, CashPage,
                    TeamPage, PublicMenuPage
src/styles.css      identidade visual completa (CSS próprio)
```

## Limitações conhecidas

- Sem roteador: a navegação interna é por estado (recarregar volta ao
  Início — ou ao KDS, para cozinha — mantendo sessão e estabelecimento).
  A única URL de verdade é o cardápio público `/menu/:token`; ao hospedar,
  o servidor precisa devolver o `index.html` para esse caminho (fallback
  de SPA), senão o QR abre 404.
- Ainda não é PWA/offline-first — a fila local desenhada na arquitetura
  entra numa fase seguinte. Sem rede, o tempo real cai para polling e as
  telas mostram o erro da API.
- O status "estourado" (vermelho) ainda não existe na API; aparece só na
  legenda como reserva para os alertas da fase da câmera.

- **Integrações** (fase 4, sandbox) — cards Pix/TEF/Fiscal/Impressoras por
  praça com avisos de modo simulado; só owner/manager edita. Fila de
  impressão com reimprimir e marcar impresso/falho (simulação do agente
  local). No fechamento da comanda: gerar Pix (QR + copia-e-cola, status
  ao vivo, simular pagamento), cartão via TEF simulado com NSU/autorização,
  estorno; após fechar, emitir NFC-e simulada, ver DANFE e imprimir
  conta/comanda de praça. Catálogo ganha NCM/CFOP/CSOSN opcionais.
