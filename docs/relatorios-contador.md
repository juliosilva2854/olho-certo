# Relatórios do dono + pacote do contador (migration 0019)

Item 5 de 5: o dono enxerga o período em números — comparativo, curva
ABC, pico, equipe, cancelamentos/descontos com motivo, mesa/giro,
margem e canais — e baixa o pacote mensal do contador em ZIP. Tudo
**só dono/gerente** (caixa, garçom e cozinha recebem 403; quem não é
membro, 404), no fuso **America/Sao_Paulo**, com exportação auditada.

## Captura de motivo

Cancelar item, cancelar comanda, recusar/cancelar delivery e desconto
manual **acima do limite configurável** exigem motivo: lista fechada
(`erro_lancamento`, `cliente_desistiu`, `produto_indisponivel`,
`qualidade`, `demora`, `cortesia`, `fidelizacao`, `erro_preco`,
`outro`) + texto livre opcional (`outro` pede o texto; texto livre
sozinho, campo legado `reason`, continua aceito). Cada ajuste grava
em `order_adjustments`: tipo (`item_cancel`, `order_cancel`,
`manual_discount`), valor em centavos, código/texto, **autor e papel
no momento** e horário. A auditoria dos eventos também leva
código/texto/valor.

- **Limite do desconto**: em Configurações → Operação. Padrão: acima
  de **10% do subtotal**; limite em R$ opcional (vale o que passar
  primeiro). 100% desliga a exigência pelo percentual; R$ vazio
  desliga o limite em valor. Abaixo do limite o motivo é opcional,
  mas o desconto manual **sempre** grava ajuste (com ou sem motivo),
  para o relatório por atendente fechar. Cupom e pontos não contam
  para o limite (já têm registro próprio).
- **Sem quebrar fluxo**: as recusas antigas vêm primeiro — item em
  preparo continua 409, comanda fechada/cancelada 409, delivery em
  status não cancelável 409, pagamento insuficiente continua com os
  detalhes de antes. Só depois cobra o motivo: **400** com
  `error.details.reasonRequired = true` e a lista de códigos.
- **Valor do cancelamento de comanda**: subtotal dos itens ainda não
  cancelados (item já entregue entra — é o valor perdido).
- **Offline**: o fechamento enfileirado leva `discountReasonCode`/
  `discountReasonText`; o autor é quem lançou offline (se ainda for
  membro) ou quem sincroniza. Desconto acima do limite sem motivo
  cai para revisão na sincronização.
- **Legado** (antes da 0019): comanda/item cancelados e desconto
  manual antigos sem ajuste entram no relatório como "registro
  antigo", sem autor e sem duplicar item derrubado pelo cancelamento
  da comanda.

## Relatórios

Tela **Gestão → Relatórios** (bloqueada p/ caixa/garçom/cozinha e
sessão PIN, como o Financeiro). Período configurável (hoje, 7/30
dias, este mês, mês passado ou datas livres); o **período anterior**
é o bloco imediatamente anterior com o mesmo número de dias. Venda
conta pelo fechamento; cancelamento/desconto, pelo momento do
ajuste. Cada relatório exporta **CSV** (separador `;`, BOM UTF-8,
fórmula neutralizada) e a exportação gera auditoria
(`reports.export_csv`).

- **Comparativo**: receita, comandas, ticket médio, descontos,
  cancelamentos e CMV estimado, atual × anterior com variação %.
- **Curva ABC**: receita e quantidade por produto; A até cruzar 80%
  da receita acumulada, B até 95%, C o resto (quem cruza a faixa
  ainda é da classe anterior). Receita = quantidade × preço final do
  item, com adicionais, sem desconto da comanda nem taxa de serviço.
  Taxa de entrega fica fora (reportada à parte).
- **Pico (heatmap)**: dia da semana × hora de fechamento, comandas e
  receita por casa, com pico e totais por hora/dia. Legível em TV e
  celular (rola dentro do próprio quadro).
- **Garçom/atendente**: vendas, comandas, ticket e itens pela
  comanda de quem atendeu (`waiterId`); cancelamentos e descontos
  por **quem fez** o ajuste — podem ser pessoas diferentes, de
  propósito.
- **Cancelamentos e descontos**: lista com tipo, item, motivo
  (código + texto), autor/papel, valor e horário; resumos por tipo,
  motivo e autor.
- **Tempo de mesa e giro**: tempo médio/mediano de permanência
  (abertura → fechamento das comandas de mesa), giro em
  comandas/mesa/dia sobre as mesas ativas e detalhe por mesa.
- **Margem por produto**: preço de catálogo × custo da ficha técnica
  (CMV), margem % e estimada no período. Estima pizza meio a meio,
  componentes de combo e fichas de adicionais/opções; marca custo
  incompleto quando falta ficha e lista produto sem ficha sem
  margem.
- **Vendas por canal**: o relatório de canais já existente
  (salão, balcão, QR, delivery próprio, iFood, 99Food, WhatsApp),
  integrado com bruto do período anterior e variação; taxa é
  estimativa pelo percentual snapshot do pedido.

Rotas: `GET /tenants/:id/reports?from&to&tz`,
`GET /tenants/:id/reports/:relatorio.csv` (`comparativo`, `abc`,
`heatmap`, `garcons`, `cancelamentos-descontos`, `mesas`, `margem`,
`canais`; desconhecido = 404) e
`GET /tenants/:id/reports/accountant-package.zip`.

## Pacote mensal do contador

Na mesma tela: escolha o mês e baixe o **ZIP** (gerado no servidor,
sem dependência nova; também aceita `from`/`to`). Download só
dono/gerente, com auditoria `reports.accountant_export` (período,
arquivos e totais). CSVs com BOM UTF-8, separador `;`, valores em
reais com vírgula e proteção contra injeção de fórmula (número
negativo puro continua número).

| Arquivo | Conteúdo |
|---|---|
| `README.txt` | Explica cada arquivo e avisa: fiscal é **simulado, sem valor fiscal**, sem transmissão à SEFAZ |
| `01-vendas-por-dia.csv` | Todos os dias do período (inclusive zerados): comandas, subtotal, descontos, taxa de serviço, total |
| `02-vendas-por-metodo-pagamento.csv` | Por método; dinheiro **líquido de troco**, para somar o total de vendas |
| `03-taxas-canal-servico.csv` | Por canal: bruto, taxa estimada do canal, taxa de serviço, líquido estimado |
| `04-documentos-fiscais-simulados.csv` | Documentos emitidos no período (simulados, sem valor fiscal) |
| `05-financeiro.csv` | Lançamentos manuais por competência (receita/despesa); a venda derivada fica no arquivo 01 p/ não duplicar |
| `06-estoque-cmv.csv` | Por insumo: entradas, saídas, perdas, ajustes, saldo atual, custo médio e CMV do período |
| `07-cupons-pontos.csv` | Cupons usados e pontos ganhos/resgatados/expirados — **sem telefone nem nome do cliente** |
| `08-cancelamentos-descontos.csv` | Ajustes do período com motivo e autor |

As somas fecham entre arquivos: vendas por dia = por método
(líquido) = bruto por canal.

## Limitações conhecidas

- Fiscal continua **simulado** (adaptador sandbox): o pacote não
  substitui escrituração nem transmissão à SEFAZ.
- Taxa de canal e CMV são **estimativas** (percentual snapshot e
  ficha técnica); produto sem ficha não entra na margem.
- Ajustes anteriores à 0019 não têm autor/motivo ("registro
  antigo"); a captura vale dali em diante.
- O ZIP é "stored" (sem compressão) para não adicionar dependência;
  o tamanho é o dos CSVs, pequeno para um mês típico.
