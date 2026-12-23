# Cardápio interativo configurável: coletivo × individual

O cardápio digital da mesa (QR) tem três modos, escolhidos pelo
estabelecimento em **Configurações → Cardápio digital da mesa**:

| Modo | Como funciona |
|---|---|
| **Coletivo (mesa)** | Um QR por mesa e **uma comanda compartilhada**. Todos na mesa veem a mesma comanda ao vivo, qualquer um adiciona itens (com o nome de quem pediu), o total é da mesa. Pedir a conta fecha a mesa toda, com **divisão igualitária opcional** registrada (ex.: total ÷ 4). É o comportamento original do QR — e o padrão. |
| **Individual (pessoa)** | O QR identifica a mesa, mas **cada cliente entra com nome/apelido e tem sua comanda individual** vinculada à mesa. Cada um pede, acompanha só o seu, pede sua conta e paga separado — inclusive **Pix pelo celular**. No PDV a mesa aparece com as comandas individuais agrupadas (nome, total, status); dá para fechar uma a uma (modal da comanda) ou a mesa inteira de uma vez. A cozinha (KDS) recebe os itens com **pessoa + mesa**. |
| **Ambos (cliente escolhe)** | Ao escanear o QR, cada pessoa escolhe entre a comanda da mesa toda ou a sua individual. Os dois jeitos coexistem na mesma mesa/sessão. |

Uma mesa específica pode ter modo próprio (**Salão → editar mesa →
Cardápio digital nesta mesa**); sem override, vale o modo da casa.
Trocar o modo vale na hora para quem escanear o QR depois; quem já
entrou continua na comanda/modo em que entrou até a sessão terminar.

## A experiência do cliente (celular)

Mobile-first (360–430px sem rolagem horizontal, alvos ≥ 44px,
safe-area), com a identidade do estabelecimento (logo/iniciais, cor de
acento, mensagem do QR), tema claro/escuro (segue o aparelho, com
botão para trocar) e valores em R$:

1. Escaneia o QR da mesa e **entra** (nome obrigatório no individual,
   opcional no coletivo; no modo "ambos", escolhe o jeito de pedir).
   O aparelho guarda o token do participante — reabrir o link volta
   para a mesma comanda.
2. **Busca** no cardápio, categorias com navegação fixa, **foto do
   produto** (URL cadastrada no Catálogo; sem foto, placeholder com a
   inicial), descrição e preço.
3. Monta o pedido com quantidades e **observação por item**
   (ex.: "sem cebola"), **revisa o carrinho** e envia. Não há
   adicionais/complementos estruturados no modelo atual — a observação
   por item é o canal (documentado como limite abaixo).
4. Acompanha a comanda **ao vivo** (atualização a cada ~4s): itens
   com status *recebido → preparando → pronto → entregue*, quem pediu
   cada item (coletivo), subtotal, taxa de serviço (quando exibida),
   total, já pago e falta.
5. **Chamar garçom**, **pedir a conta** (a sua, no individual; a da
   mesa, no coletivo, com divisão igualitária opcional) e **pagar no
   Pix pelo celular** (adaptador Pix existente, simulado/sandbox:
   QR + copia e cola; a confirmação marca a comanda da pessoa como
   paga e, com os itens entregues, fecha a comanda dela — sem mexer
   nas dos outros).

## Como operar

- **Configurar o modo**: Configurações → Cardápio digital da mesa
  (dono/gerente). A prévia mostra como o cliente vê.
- **Imprimir os QRs**: na mesma tela, *Gerar folha de QRs das mesas*
  monta a folha com nome da casa, número/nome da mesa e o QR de cada
  mesa ativa; *Imprimir QRs* abre a impressão (só a folha sai no
  papel). Por segurança, só o **hash** do token fica guardado: mesa
  que já tem QR ativo não tem o link recuperável — para imprimir
  todas de uma vez, use *Gerar novos QRs para todas as mesas* (os
  impressos antigos param de funcionar na hora). QR avulso continua no
  Salão (modal da mesa), com rotação individual.
- **Foto do produto**: Catálogo → editar produto → *Foto no cardápio*
  (URL http(s) da imagem).
- **PDV**: mesa com comandas individuais mostra o total somado no
  mapa/lista e a seção *Comandas individuais por mesa* (pessoa, itens,
  total, conta pedida). *Abrir* fecha aquela pessoa no modal normal
  (desconto, taxa, formas de pagamento, Pix/TEF); *Fechar mesa
  inteira* fecha individuais + comanda da mesa cobrando o restante de
  cada uma na forma escolhida — quem já pagou pelo celular não é
  cobrado de novo. Item não entregue bloqueia o fechamento, como no
  restante do PDV.
- **KDS**: cada item mostra **pessoa · mesa** quando veio do QR com
  nome (individual ou coletivo identificado).
- **Transferência**: transfere a comanda principal da mesa; as
  individuais e os participantes vão junto. Comanda individual não
  transfere sozinha.

## Desenho de dados (migration 0011)

- `tenant_settings.menu_mode` (`collective` | `individual` | `both`,
  padrão `collective`) e override opcional `dining_tables.menu_mode`
  (NULL = herda a casa).
- A **comanda raiz** da mesa continua sendo a única comanda aberta sem
  pai por mesa (a "sessão" da mesa; índice único parcial trocado para
  `parent_order_id IS NULL`). No individual, cada pessoa tem uma
  **comanda-filha** em `orders` (`parent_order_id` → raiz, mesma mesa,
  `participant_name`/`customer_name` com o nome) — reaproveita itens,
  KDS, pagamentos, caixa, estoque/CMV e financeiro sem duplicar
  modelo. Raiz sem itens **fecha sozinha com total zero** quando a
  última filha fecha/cancela, e a mesa só libera quando não há
  nenhuma comanda aberta.
- `order_participants`: quem entrou pelo QR (mesa, raiz, comanda de
  destino, modo escolhido, nome) guardando só o **hash SHA-256** do
  token opaco do participante — nunca o token em claro. FKs compostas
  `(tenant_id, id)` como no restante do projeto; CHECK garante
  individual ⇔ comanda-filha e nome obrigatório no individual.
- `order_items.author_name` (+ `author_participant_id`): snapshot de
  quem pediu, para a mesa coletiva e o KDS identificarem.
- `products.image_url`: foto do produto (URL http(s)).
- Divisão igualitária: `orders.split_count` (já existia) registrado ao
  pedir a conta no coletivo; é informativa — o fechamento no caixa
  continua aceitando múltiplas formas de pagamento.

PgStore e MemoryStore espelham as regras (transação no Postgres:
trava da mesa ao entrar, fechamento da mesa tudo-ou-nada).

## API pública (sem login)

Base `/public/menu/:token` (token do QR da mesa; inválido = 404
genérico; POSTs com rate-limit por IP+token, 60/min):

| Rota | O que faz |
|---|---|
| `GET /` | Cardápio + identidade + `settings.menuMode` efetivo + fotos. |
| `POST /join` `{name?, mode?}` | Entra na mesa; devolve `participantToken` (uma vez) + sessão. Modo divergente do configurado = 409; individual sem nome = 400. |
| `GET /session` | Minha comanda (individual) ou comanda da mesa (coletivo), pessoas na mesa, totais. Header `x-participant-token`. |
| `POST /orders` `{items[]}` | Envia itens p/ a comanda do participante (autor registrado). Sem token = QR legado coletivo (recusado no modo individual). |
| `POST /bill` `{splitCount?}` | Pede minha conta / conta da mesa (+ divisão). |
| `POST /call` `{kind}` | Chamar garçom / pedir conta (legado, aceita participante). |
| `POST /pix` | Cobrança Pix do restante da comanda do participante (adaptador simulado; exige integração Pix habilitada). |
| `GET /pix/:intentId` | Status da cobrança (confirmação via webhook). |
| `POST /pix/:intentId/simulate-pay` | Sandbox: confirma como se o webhook tivesse chegado; marca paga e fecha se entregue. |

Isolamento: token de participante de outra mesa/tenant responde 404;
sem token, 401. Cobrança Pix de outra pessoa responde 404.

Rotas da equipe: `GET /tenants/:id/tables/:id/session` (agrupado),
`POST /tenants/:id/tables/:id/close-session` `{method,
serviceFeePercent?}` (caixa) e `POST /tenants/:id/tables/qr-print`
`{rotateExisting?}` (dono/gerente).

## Limites honestos

- **Pix é simulado** (sandbox), como o restante dos pagamentos: nenhum
  provedor real conectado. Com provedor real, quem confirma é o
  webhook assinado já existente — a tela acompanha o status da
  cobrança; o botão "Já paguei (simulado)" some nesse cenário.
- **Sem adicionais estruturados** (ex.: "bacon +R$ 5"): o modelo de
  catálogo atual não tem complementos; observação por item cobre o
  pedido, mas não precifica adicional. É o próximo passo natural do
  catálogo se a casa precisar.
- **Tempo real por polling** (~4s) no celular, não SSE: simples e
  suficiente para status de item/conta; o SSE existente segue para a
  equipe (PDV/KDS/salão). Quem está com a tela fechada não recebe
  push.
- O token do participante fica no **localStorage do aparelho**:
  trocar de celular = entrar de novo (no individual, isso abre outra
  comanda com o mesmo nome; o caixa fecha as duas). Não há login do
  cliente nem recuperação de comanda.
- Foto é **URL externa** (sem upload/hosting nesta fase), igual à
  logo do estabelecimento.
- Divisão igualitária é **registro/informação** para a mesa; cobrar
  cada parte separadamente no coletivo continua sendo no caixa
  (múltiplas formas) ou migrando a casa para o modo individual/ambos.
