# Adicionais, opções e combos (migration 0016)

Grupos de modificadores com preço, combos com preço fechado e
escolha de componentes, e pizza meio a meio — valendo no PDV, no
cardápio QR (coletivo e individual), no delivery próprio e no
lançamento offline. O servidor é a autoridade: o cliente manda só
ids e quantidades; validação e preço são sempre recalculados a
partir do catálogo.

## Modelo

### Grupos de modificadores e opções

- Um **grupo** (`modifier_groups`) tem nome, `required`
  (obrigatório/opcional), `minSelect`/`maxSelect` (máximo `null` =
  sem limite), ordem e ativo/inativo.
- O grupo vale para os **produtos** e/ou **categorias** marcados
  (`modifier_group_products` / `modifier_group_categories`). Os
  grupos efetivos de um produto são a união dos dois vínculos, sem
  duplicar grupo. Só grupos e opções **ativos** aparecem/valem no
  lançamento.
- Cada **opção** (`modifier_options`) tem nome e preço adicional em
  centavos (0 = sem custo, ex.: "sem cebola"). A mesma opção pode
  ser escolhida com quantidade maior que 1; a contagem do grupo
  soma as quantidades.
- Mínimo efetivo = `max(minSelect, required ? 1 : 0)`.
- Opção pode ter **ficha técnica própria** (`option_recipe_items`):
  insumos baixados do estoque no fechamento, por unidade escolhida.

### Combo

- Produto com `kind = "combo"`; o preço do produto é o **preço
  fechado**.
- **Componentes fixos** (`combo_components`) sempre vão.
- **Slots de escolha** (`combo_slots` + `combo_slot_options`), ex.:
  "Escolha a bebida": obrigatório/opcional, min/max, opções são
  produtos do catálogo com quantidade e **extra opcional** sobre o
  preço fechado.
- Combo não pode conter ele mesmo; a definição só salva em produto
  `kind = "combo"`.

### Pizza meio a meio

- Produto com `kind = "pizza"` é um sabor. Inteira: preço do sabor.
- Meio a meio: o lançamento informa o segundo sabor; o item guarda
  as duas metades com **observação por metade**.
- Preço pela **maior** (`highest`) ou pela **média** (`average`,
  arredondada para cima no centavo). Regra configurável por
  estabelecimento (`tenant_settings.pizza_pricing_mode`, padrão
  maior) e por sabor (`products.pizza_pricing_mode`; `null` herda a
  casa — a regra do sabor base vence).
- Grupos de adicionais considerados são os do sabor base.

## Lançamento (payload de seleção)

Mesmo formato em PDV, QR, delivery próprio e sincronização
offline. Cliente nunca manda preço (se mandar, é ignorado):

```jsonc
"selection": {
  "modifiers": [{ "optionId": "…", "quantity": 2 }],
  "comboChoices": [{ "slotId": "…", "productId": "…", "quantity": 1 }],
  "pizza": {
    "secondFlavorProductId": "…",
    "firstNote": "sem orégano",
    "secondNote": "bem passada"
  }
}
```

Validação no servidor (`resolveItemSelection`):

- obrigatório/min não atingido → **400**;
- acima do máximo → **400**;
- opção/sabor/componente de outro tenant ou inexistente → **404**;
- opção de grupo inativo/não aplicável ao produto, opção inativa,
  escolha fora do slot, meio a meio em produto comum, segundo
  sabor que não é pizza → **400**.

Preço final por unidade = base (produto / combo fechado / pizza
maior ou média) + adicionais + extras de slot, tudo em centavos
inteiros a partir do catálogo.

## Snapshot, KDS e impressão

O item da comanda grava `basePriceCents`, `unitPriceCents` (final)
e o snapshot das escolhas (`order_item_modifiers` /
`order_item_components`: nome, preço, quantidade, slot, observação
da metade). Mudar preço de opção/componente depois **não** altera
comanda já lançada; excluir opção/produto preserva o snapshot
(`ON DELETE SET NULL` no vínculo).

KDS, comanda do PDV, sessão do QR, tracking do delivery e os
tickets de praça/conta mostram adicionais, componentes do combo e
metades (`1/2 <sabor> (obs.)`).

## Estoque

Baixa no fechamento, expandida:

- produto comum / pizza inteira: ficha do produto;
- combo: a ficha de **cada componente** fixo/escolhido
  (× quantidade do componente × quantidade do item) — e a ficha do
  próprio produto combo também, se houver uma cadastrada
  (normalmente fica vazia);
- pizza meio a meio: **0,5 × ficha de cada sabor**;
- adicional com ficha própria: insumos da opção × quantidade
  escolhida × quantidade do item.

## Gestão e papéis

- Catálogo → aba **Adicionais e combos**: grupos, opções, vínculos
  com produtos/categorias e ficha técnica da opção.
- Produto: tipo (comum/combo/pizza) e regra de meio a meio do
  sabor no formulário; componentes/slots do combo no botão
  "Componentes do combo" da lista.
- Configurações: regra de preço da casa p/ meio a meio.
- Leitura p/ qualquer membro; **escrita só owner/manager**
  (servidor barra com 403; tela esconde as ações).

Rotas: `GET/POST /tenants/:id/modifier-groups`,
`PATCH/DELETE …/modifier-groups/:id`,
`POST …/modifier-groups/:id/options`,
`PATCH/DELETE …/modifier-options/:id`,
`GET/PUT …/products/:productId/combo`,
`GET/PUT …/modifier-options/:optionId/recipe` (ficha segue a
feature de plano `estoque`). Produtos das listagens e dos
cardápios públicos já vêm enriquecidos com `kind`,
`pizzaPricingMode`, `modifierGroups` efetivos e `combo`.

## Offline

Item com modificadores lançado offline entra na fila com a
`selection` no payload da operação; o preço estimado e o resumo
das escolhas são só exibição local. Na sincronização o servidor
valida e precifica como num lançamento online; seleção inválida
(ex.: grupo virou obrigatório) é rejeitada p/ revisão, sem lançar.

## Limitações / pendências

- Webhooks de canais externos (iFood/99Food/WhatsApp simulados)
  ainda não carregam seleção de modificadores — o escopo foi PDV,
  QR e delivery próprio.
- Adicionais são os do sabor base na pizza meio a meio (não há
  grupo por metade).
- Combo dentro de combo é permitido como componente (a baixa usa a
  ficha do componente, sem expandir recursivamente os componentes
  dele).

## Testes

- API: `services/api/test/adicionais-combos.test.ts` (7 testes:
  preço/snapshot/KDS, isolamento e papéis, combo, meio a meio
  maior/média, estoque, cardápio público QR/delivery, offline).
- Web: `apps/web/test/item-options-core.test.ts` (preço estimado,
  validação, payload, resumo, linhas de detalhe).
- Migration 0016 e fluxo do `PgStore` validados em PostgreSQL real
  descartável (migrations do zero + grupo/opção/combo/item/KDS/
  settings).
