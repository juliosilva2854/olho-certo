# Revisão geral — caça a "erro interno" (23/12/2026)

Auditoria completa da API, dos dois stores (Memory/Pg), das migrations
0001–0009 e do web, motivada pelos "erro interno" vistos no uso real
(PostgreSQL via Docker na máquina do Julio). Sem redesenho visual, sem
painel novo: só correção do existente.

## Como foi auditado

- **Fuzz de rotas**: script descartável exercitando **2.260 chamadas**
  contra a API (MemoryStore): todas as ~110 rotas com corpos inválidos
  (tipos errados, strings de 5 mil e de 2 MB, negativos, frações,
  JSON malformado, corpo vazio, content-type errado), ids inexistentes/
  malformados/de outro tenant, query strings lixo, sem auth/token lixo,
  estados inválidos (fechar comanda fechada, avançar item entregue,
  fechar caixa fechado, estornar duas vezes, delivery terminal…) e
  concorrência simples (fechar/abrir caixa/aceitar delivery/pagar Pix
  em paralelo — todos serializam certo: um vence, o outro recebe 409
  ou `duplicate: true`).
- **PgStore × migrations**: leitura integral dos dois, cruzamento
  automático de tabelas/colunas dos INSERT/UPDATE com o schema,
  conferência de FKs/CHECKs/índices únicos e dos alvos de
  `ON CONFLICT`, e simulação dos tipos que o driver `pg` devolve
  (numeric/bigint como string, date como Date local).
- **Web**: leitura do cliente de API e varredura de padrões (catch
  silencioso, `confirm`/`alert` nativos, labels/aria, foco visível,
  estados vazio/loading/erro, conversões numéricas de formulário).

### PostgreSQL real: NÃO foi exercitado nesta revisão

Não havia `postgres`/`psql`/`docker` no ambiente e a instalação via
apt foi **negada** pelo usuário — não foi contornada. As migrations
não rodaram num Postgres de verdade aqui. O que foi feito no lugar:
auditoria estática completa (acima) + correções de divergência
Pg×Memory reproduzidas na memória quando possível + rede de segurança
no handler de erro para constraint do Postgres nunca virar 500.
**Pendente**: rodar migrations 0001–0009 + smoke contra um Postgres
real (na máquina do Julio, onde já roda via Docker) para confirmar.

## Bugs corrigidos

### Causas prováveis do "erro interno" no uso real (só no Postgres)

1. **Excluir mesa com comanda no histórico → 500**
   (`pg-store.deleteTable` / `memory-store.deleteTable`).
   A FK `orders.table_id` é `ON DELETE SET NULL`, mas o CHECK
   `type='table' ⇒ table_id NOT NULL` faz o DELETE falhar com
   violação de CHECK — mesmo com a comanda já fechada/cancelada.
   Na memória excluía e deixava `tableId` pendurado. Correção: os
   dois stores recusam com **409** "Mesa possui comandas no
   histórico; desative a mesa em vez de excluí-la" (DELETE atômico
   com `NOT EXISTS` no Pg). Teste de regressão incluído.
2. **Chave Pix longa → 500 ao gerar QR** (`app.ts`).
   `pixKey` aceitava até 200 caracteres, mas o campo 26 do BR Code
   estoura com chave > 77 e `buildStaticPixBrCode` lançava `Error`
   genérico. Correção: schema limita a 77 com mensagem clara e as
   rotas de intent/static convertem chave longa já gravada em
   **409** amigável.
3. **Destino de impressão > 200 caracteres → 500 no Postgres**
   (`app.ts` print). Nome (80) + endereço (200) da estação gerava
   `destination` de até 283 chars; a coluna tem CHECK ≤ 200.
   Correção: trunca em 200.
4. **rtspUrl com caminho longo → 500 no Postgres** (`app.ts`).
   URL de até 1000 chars gerava `rtsp_path` > 500 (CHECK da coluna).
   Correção: valida host ≤ 255 / path ≤ 500 na rota → 400.
5. **Quantidade 0,0001 em estoque/ficha técnica → 500 no Postgres**
   (dois stores). `roundQty` arredonda p/ 0 (numeric(14,3)) e o
   CHECK `quantity > 0`/`<> 0` estourava; na memória gravava
   movimento zerado. Correção: **400** "Quantidade pequena demais
   (mínimo 0,001)" nos dois stores.
6. **Overflow de integer em centavos** (dois stores + rota de
   fechamento). Subtotal/total/troco acima de 2.147.483.647
   (preço alto × quantidade) estourava as colunas `integer` no
   Postgres. Correção: **400** amigável antes de gravar; baixa de
   estoque automática satura o custo no teto em vez de derrubar o
   fechamento; movimento manual de estoque acima do teto/saldo
   acima do numeric(14,3) vira 400 (sem mutar estado na memória).
7. **`sum(...)::int` estourando em agregações do PgStore**
   (subtotal da comanda, caixa, dashboard, admin, total do cliente).
   Correção: `::bigint` + `Number()` nos mappers.
8. **Tipos do driver divergindo do contrato** (`PgStore`).
   `date` voltava como `Date` à meia-noite **local** — em fuso a
   leste de UTC o dia voltava um (vencimento/pagamento do
   financeiro). `numeric`/`bigint` voltam como string (mappers já
   faziam `Number()`, mas qualquer campo esquecido vazaria string
   p/ o web). Correção: parsers registrados no construtor —
   date como string `YYYY-MM-DD`, numeric/bigint como number.
9. **Percentual com 3+ casas divergia** (`discountPercent`,
   `serviceFeePercent`, `feePercent` do canal): `numeric(5,2)`
   arredondava no banco e a memória guardava o valor cheio.
   Correção: arredonda p/ 2 casas na entrada, nos dois stores.
10. **Falha ao gravar auditoria derrubava ação já concluída**
    (`PgStore.audit`). Correção: auditoria loga o erro e não
    propaga — o usuário não recebe 500 depois de a ação ter dado
    certo (e não tenta de novo duplicando).

### Handler global / mensagens

11. **Corpo > 1 MiB → 500** (limite padrão do Fastify sem tratamento).
    Correção: erros 4xx do Fastify (413/415/400…) viram resposta
    tratada em português. Idem **rede de segurança p/ erro do
    Postgres** que escapar dos stores: 23505→409, 23503→409,
    23514/23502/22003/22P02→400, sempre com mensagem amigável e
    detalhe técnico só no log.
12. **Rota inexistente** devolvia o 404 padrão do Fastify, em inglês
    e fora do formato `{error:{code,message}}`. Correção:
    `setNotFoundHandler` no formato da API, em português.
13. **Validação 400 genérica e em inglês**: mensagem era só "Dados
    inválidos" e os `details` do zod vinham em inglês ("Invalid
    option: expected one of…"). Correção: locale pt-BR do zod e
    mensagem com o primeiro problema (`Dados inválidos: email — …`).
14. **500 sem log útil**: `logger: false` e `app.log.error` mudo.
    Correção: log estruturado JSON no servidor (método, rota sem
    query, mensagem e stack — sem corpo/headers/segredo), Fastify
    com logger ligado no `server.ts` e `redact` de
    Authorization/X-Edge-Token/X-Signature/Cookie. Mensagem ao
    cliente deixou de ser "Erro interno" seco.
15. **Rate-limit de login travava uso legítimo**: contava também
    login certo (11 logins em 15 min = 429). Correção: login certo
    zera o contador; o limite fica p/ força bruta.
16. **`PORT` inválida** (`PORT=abc`) quebrava com erro críptico do
    listen. Correção: validação na config com mensagem clara.
17. **SSE**: escrita em socket já fechado podia lançar exceção.
    Correção: `safeWrite` com guarda de `writableEnded/destroyed`.
18. **Busca de clientes no Pg** não escapava curingas do LIKE
    (`%`/`_` buscavam tudo); memória era literal. Correção: escapa.

### Web (UX)

19. **`errorMessage` mostrava "Erro interno" cru** vindo da API.
    Correção: 5xx/`internal_error` vira "Algo deu errado no
    servidor. Tente novamente; se continuar, avise o suporte." e
    `validation_error` exibe o primeiro detalhe do campo.
20. **Limiar de regra de alerta** (Câmeras): apagar o campo virava
    `0` (API rejeita `salao_cheio` < 1 e o valor "sumia").
    Correção: ignora vazio/inválido e limita a 1–100/1440.
21. **Tempo estimado do delivery próprio** aceitava fração
    (ex.: 45,5) e só falhava na API com erro genérico. Correção:
    valida inteiro 1–1440 com mensagem inline (toast).

## Auditado e estava ok

- **Autenticação/autorização**: isolamento entre tenants (404 p/
  não-membro em tudo), papéis por rota, tenant suspenso, admin só
  p/ `platform_role`, convites/reset com token único e expiração,
  refresh rotativo com detecção de reuso, rate-limits públicos.
- **Estados e concorrência**: fechar/cancelar/transferir comanda,
  KDS, caixa, intents Pix/TEF (confirmar/cancelar/estornar),
  fiscal, delivery (transições e terminais), alertas ack/resolve —
  tudo responde 409/404 tratado; paralelos serializam.
- **Duplicados** (categoria/área/mesa/canal/insumo/e-mail/slug,
  case-insensitive): 409 com mensagem própria nos dois stores.
- **Webhooks** Pix/delivery: HMAC sobre corpo cru, idempotência,
  503 tratado sem segredo configurado (único 5xx restante no fuzz,
  intencional e com mensagem clara).
- **Schema × PgStore**: nenhuma tabela/coluna inexistente nos
  INSERT/UPDATE; todo `ON CONFLICT` tem índice único correspondente;
  nomes de constraint dos `DROP` da 0009 seguem o padrão automático
  do Postgres (`tabela_coluna_check`); FKs RESTRICT têm guarda 409
  na aplicação (categoria/área/canal/insumo).
- **Web**: estados vazio/loading (skeleton)/erro com retry e
  confirmações destrutivas já existiam nas telas; toasts de sucesso/
  erro; labels e `aria-label` amplos; foco visível; responsivo com
  breakpoints e `prefers-reduced-motion`; textos em português;
  `lang="pt-BR"`. Nada redesenhado.

## Testes

- **14 testes novos** em `services/api/test/revisao-geral.test.ts`
  (um por bug acima + smoke ponta a ponta
  cadastro→catálogo→salão→estoque/ficha→caixa→comanda→KDS→Pix
  simulado→fechamento com baixa de estoque→dashboard→delivery
  simulado até entregue→financeiro/DRE/CSV→alertas via simulador).
- API: **76/76 testes passando** (62 anteriores + 14 novos),
  typecheck e build limpos.
- Web: typecheck e build limpos (aviso pré-existente de chunk
  > 500 kB, sem relação com esta revisão).
- Camera-edge (Python, não tocado): 27 testes OK.
- Fuzz pós-correção: 2.260 chamadas, **zero 500** (só o 503
  intencional do webhook Pix sem segredo).

## Pendências / riscos restantes

1. **Postgres real não exercitado** (ver acima): rodar migrations
   0001–0009 do zero + o smoke contra o Docker do Julio e confirmar
   os fluxos principais no PgStore. É a validação que falta.
2. Chunk do web > 500 kB (code-splitting) — performance, não erro.
3. Rate-limits e barramento SSE seguem em memória por processo
   (documentado; Redis quando escalar).
4. Refresh simultâneo com o mesmo token (duas abas sem compartilhar
   a fila do web) ainda pode revogar a sessão por detecção de
   reuso — comportamento de segurança intencional.
