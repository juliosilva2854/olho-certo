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

## Estrutura

```
index.html          entrada (título, favicon olho+check)
src/main.tsx        bootstrap React
src/App.tsx         shell autenticado, navegação, troca de estabelecimento
src/auth.tsx        sessão (login/cadastro/logout, tenant ativo)
src/api.ts          cliente HTTP + refresh automático no 401
src/resources.ts    chamadas tipadas de catálogo/salão/equipe
src/types.ts        tipos e rótulos do contrato da API
src/lib.ts          formatação (R$ <-> centavos)
src/components.tsx  logo, modal, confirmação, toast, estados de lista
src/pages/          AuthPage, HomePage, CatalogPage, SalonPage, TeamPage
src/styles.css      identidade visual completa (CSS próprio)
```

## Limitações conhecidas

- Sem roteador: a navegação é por estado (recarregar volta ao Início,
  mantendo sessão e estabelecimento). Rotas/URLs entram quando houver
  telas compartilháveis (cardápio QR, KDS).
- Ainda não é PWA/offline-first — isso entra na fase 3 (pedidos), junto
  com a fila local desenhada na arquitetura.
- O status "estourado" (vermelho) ainda não existe na API; aparece só na
  legenda como reserva para os alertas da fase da câmera.
