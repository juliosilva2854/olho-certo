# Reservas e fila de espera

Item 3 da leva pós-lançamento (migration **0017**). A casa aceita
reserva pelo link público e fila de espera presencial/virtual; a
equipe gere tudo na tela **Reservas e Fila** (menu Operação), com
atualização ao vivo (SSE `reservation.updated`/`waitlist.updated` +
polling de reserva). Avisos ao cliente (confirmação, lembrete,
chamada) são **simulados/registrados** — nenhum WhatsApp/SMS real é
enviado nesta fase, como os demais adaptadores sandbox.

## Modelo

- `reservation_settings` — configuração por estabelecimento (linha
  opcional; sem linha valem os defaults). Tabela própria, e não
  `tenant_settings`, para a cozinha não ler nem a configuração.
  Guarda também o hash do token do link público.
- `reservations` — data/hora, pessoas, nome, telefone (só dígitos),
  status `pendente/confirmada/sentada/no_show/cancelada`, mesa e
  comanda vinculadas ao sentar, código curto `R-XXXXXX` (referência,
  **não** é credencial), hash do token de acompanhamento,
  observações, origem `public`/`staff`, marcos de confirmação/
  sentada/cancelamento/no-show.
- `waitlist_entries` — nome, telefone (obrigatório no link, opcional
  presencial), pessoas, status
  `aguardando/chamado/sentado/cancelado`, origem, código `F-XXXXXX`,
  hash do token de acompanhamento, mesa/comanda ao sentar,
  `called_at`. **Posição é derivada** da ordem de chegada entre quem
  aguarda — não há coluna de posição para dessincronizar.
- `guest_notifications` — avisos simulados (`confirmation`,
  `reminder`, `called`; canal sempre `simulated`; status
  `scheduled/recorded/cancelled`), com a mensagem que seria enviada.

FKs compostas `(tenant_id, id)` impedem referência cruzada entre
estabelecimentos. Índices únicos parciais barram duplicidade ativa:
mesmo telefone+horário em reserva ativa e um lugar ativo por
telefone na fila.

## Configuração (dono/gerente)

Defaults: reservas e fila ligadas, confirmação automática ligada,
capacidade 40 pessoas/janela, grade de 30 min, 10:00–23:00,
`America/Sao_Paulo`, antecedência mínima 60 min e máxima 30 dias,
duração 120 min, tolerância 15 min, grupo máximo 12 pelo link,
lembrete 120 min antes, giro médio 60 min/mesa.

- `closesAt` precisa ser depois de `opensAt` (janela virando a
  madrugada não é suportada nesta fase).
- `maxPartySize <= capacityPeople`; antecedência mínima não pode
  passar da máxima.
- **Desligar reservas/fila fecha só o link público** — a equipe
  continua anotando presencialmente. A tela deixa isso explícito.
- Sem gate de plano: o módulo vale para todos, como pedidos/catálogo.

## Capacidade e disponibilidade

Capacidade é em **pessoas por janela** `[horário, horário+duração)`:
a soma dos grupos das reservas ativas sobrepostas não passa de
`capacityPeople`. **Pendente segura lugar** até a equipe
confirmar/recusar (senão duas pendentes estouram a casa ao
confirmar). A conferência é atômica no store: sem `await` entre
checar e gravar no MemoryStore; transação com
`pg_advisory_xact_lock` por tenant no PostgreSQL.

- Público nunca reserva acima da capacidade. Equipe só com
  `overrideCapacity` e papel dono/gerente (garçom recebe 403).
- Link público exige horário na grade, dentro do funcionamento,
  antecedência mínima/máxima e grupo até o máximo. Equipe pode
  anotar fora da grade e acima do grupo máximo.
- Disponibilidade pública devolve os slots do dia com lugares
  restantes e motivo quando indisponível (`past`, `min_advance`,
  `full`); a página mostra a grade com os horários livres.

## Fluxos

**Cliente (link `/reservar/:token`, QR da porta):** escolhe
data/pessoas, vê horários reais, reserva e cai no acompanhamento
(`/reservar/:token/acompanhar/:tracking`) com código, status e
botão de cancelar. Na fila virtual entra com nome/telefone/pessoas
e acompanha posição/estimativa em `/reservar/:token/fila/:tracking`;
quando chamado, a tela destaca "Sua mesa está pronta!". O token de
acompanhamento fica guardado no aparelho; o código curto sozinho
não abre nada. Token público inválido/tenant suspenso e tracking de
outra casa respondem 404 genérico (sem enumeração). Rate-limit por
IP+token e teto de 5 criações válidas/15 min por IP+telefone;
telefone validado/normalizado.

**Equipe (tela Reservas e Fila):** agenda de hoje ou próximos 7
dias com filtro de status; confirmar/recusar pendente, editar,
cancelar, no-show (só depois da tolerância; antes, a tela confirma
de novo e usa `force`), **sentar escolhendo a mesa — a comanda abre
na hora** e fica vinculada. Fila: adicionar presencial, posição e
estimativa, chamar próximo ou um específico, rechamar, voltar para
a fila (mantém a ordem original), sentar abrindo comanda, cancelar;
encerrados do dia em lista recolhível. Resumo no topo: reservas na
agenda/pendentes, fila, mesas livres, estado do link.

**Estimativa da fila:** quem está dentro do número de mesas livres
estima 0; o restante gira em paralelo nas mesas ativas usando o
giro médio configurado (sem mesas ativas, paralelismo 1). Chamado
tem posição nula e estimativa 0.

**Link/QR da porta:** dono/gerente gera/gira em "Link e QR da
porta". Só o hash fica no banco, então o link atual **não pode ser
exibido de novo** — gerar outro invalida o anterior na hora (a tela
avisa antes). A URL usa o IP LAN/domínio (`publicUrl`), nunca
localhost, para o celular do cliente abrir.

## Avisos simulados

`SimulatedGuestNotifier` registra em `guest_notifications` a
mensagem que seria enviada: confirmação ao criar (e de novo ao
confirmar pendente), lembrete agendado para
`horário - reminderMinutesBefore` (se já venceu na criação, nasce
registrado) e chamada ao chamar/rechamar da fila. Cancelar,
no-show ou sentar cancela o lembrete agendado. Lembretes vencidos
viram `recorded` na varredura periódica de alertas e,
preguiçosamente, nas leituras da agenda/acompanhamento. A agenda da
equipe mostra o estado do lembrete rotulado como **simulado**.

## Integração com a câmera

O motor de alertas não muda. Quando há alerta `mesa_vaga` aberto
(zona vazia, mas mesa ainda consta ocupada) **e** fila aguardando:

- `GET /alerts` inclui `waitlistSuggestion` (próximo da fila) para
  a equipe do salão/caixa — a cozinha recebe `null`, sem nome de
  cliente.
- A central de alertas (Câmeras) mostra o card com o próximo e o
  botão **"Chamar próximo da fila"**.
- `GET /waitlist` inclui `freeTableAlerts` e a tela de Reservas e
  Fila mostra o banner "mesa vagou (câmera)… Chamar próximo?".

**Nada é chamado automaticamente** — a chamada é sempre clique
humano (`call-next`, com a mesa como contexto). Câmera desligada ou
sem fila: o fluxo manual é o mesmo de sempre.

## Papéis e segurança

- Configurar e girar o link público: `owner`/`manager`, com senha
  completa (sessão PIN não basta).
- Operar reservas/fila: `owner`/`manager`/`cashier`/`waiter`
  (PIN pode operar).
- Cozinha: sem acesso (403 na API; tela mostra estado restrito).
- Tokens públicos/de acompanhamento opacos, só hash SHA-256 no
  banco; logs mascaram `/public/reservations/[token]`.
- Criação pela equipe devolve o `trackingToken`, mas não o caminho
  do link do cliente (ele precisa do token público da casa, do qual
  só há hash).

## Rotas principais

Equipe: `GET/PUT /tenants/:id/reservations/config`,
`GET/POST /tenants/:id/reservations/public-token`,
`GET/POST /tenants/:id/reservations` (`?date=` ou `?from=&to=`
até 62 dias, `?status=`), `GET/PATCH /tenants/:id/reservations/:rid`,
`POST .../:rid/confirm|seat|no-show|cancel`,
`GET/POST /tenants/:id/waitlist` (`?includeFinished=true`),
`PATCH /tenants/:id/waitlist/:wid`,
`POST /tenants/:id/waitlist/call-next`,
`POST .../:wid/call|requeue|seat|cancel`.

Público: `GET /public/reservations/:token`,
`GET .../availability?date=&partySize=`,
`POST .../reservations`, `GET/POST .../reservations/:tracking[/cancel]`,
`POST .../waitlist`, `GET/POST .../waitlist/:tracking[/cancel]`.

## Testes

`services/api/test/reservas-fila.test.ts` (9 testes): defaults e
papéis da config; fluxo público completo com liberação de
capacidade e sem enumeração; conflito de capacidade na janela e
janela seguinte livre; duplicidade telefone+horário; override só de
gerente; antecedência/passado/máximo/fora do horário/fora da
grade/grupo máximo/telefone inválido; pendente→confirmar→sentar→
comanda aberta (mesa ocupada bloqueia); isolamento entre tenants;
no-show só após tolerância e lembrete vencendo; fila
posição/estimativa/chamar/voltar/sentar/sair pelo link; câmera
`mesa_vaga` sugerindo sem chamar sozinha (cozinha não vê nome);
anti-abuso por telefone; fila/reservas desligadas fechando só o
público. Suíte completa: **180 testes de API + 16 do web**
passando, typechecks e builds limpos.

## Limitações e pendências

- **Nenhum aviso real**: confirmação/lembrete/chamada são
  registrados pelo adaptador simulado. Plugar WhatsApp/SMS real é
  trabalho futuro (o ponto de troca é `SimulatedGuestNotifier`).
- A migration 0017 e o `PgStore` foram revisados manualmente, mas
  **não exercitados contra PostgreSQL real neste ambiente** (sem
  Postgres/Docker aqui); validar na máquina do Julio com o launcher
  (migrate do zero + fluxo reservar/sentar) antes de considerar o
  caminho de produção provado. Os testes automatizados rodam no
  MemoryStore, como o restante da suíte.
- Sem janela de funcionamento virando a madrugada; sem escolha de
  mesa específica pelo cliente (a equipe define ao sentar); sem
  lista de espera para horário de reserva lotado (a fila é para
  quem já chegou).
