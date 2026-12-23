# Olho Certo — integrações (pagamentos, fiscal, impressão, delivery)

> Fase 4: Pix, TEF/cartão, NFC-e/SAT/MFE e impressora ESC/POS como
> **adaptadores plugáveis por estabelecimento**. O núcleo (comanda/caixa)
> não conhece provedor: cada tenant ativa e configura seus adaptadores em
> **Integrações** no web (owner/manager).
>
> ⚠️ **Tudo nesta fase é simulado (sandbox).** Nenhum provedor real está
> conectado, nenhuma cobrança real acontece, nenhuma nota tem valor
> fiscal e nada imprime em hardware. Os provedores simulados existem para
> exercitar o fluxo inteiro (intenção → confirmação → fechamento → nota →
> impressão) antes de contratar os serviços reais.

## Princípios

- **Configuração por tenant** em `tenant_integrations`
  (`pix` / `tef` / `fiscal` / `printer`): provider, ligado/desligado e
  `config` JSON **sem segredo**.
- **Segredo nunca em texto claro**: só `secret_ref`, uma referência
  (ex.: `env:PIX_WEBHOOK_SECRET`, `vault:loja/pix`). Produção resolve a
  referência num cofre/KMS; a API mascara `secret_ref` nas respostas e
  rejeita segredo colado dentro de `config`.
- **Intenção de pagamento** (`payment_intents`): toda cobrança eletrônica
  nasce como intenção `pending` e só vira pagamento na comanda quando
  confirmada (webhook Pix ou aprovação TEF). Confirmação é **idempotente**
  (repetir não duplica pagamento), intenção vencida vira `expired`,
  estorno marca `reversed_at` no pagamento (caixa ignora estornados).
- **Fechamento integrado**: pagamentos eletrônicos já confirmados contam
  no total; o fechamento manual cobre só o restante. Troco só sai do
  excesso em dinheiro — excesso eletrônico é recusado (400).
- Interfaces em `services/api/src/integrations.ts`
  (`PixProvider`, `TefProvider`, `FiscalProvider`) com implementações
  `Simulated*` determinísticas. Plugar um provedor real = nova classe +
  registrar pelo nome do provider, sem tocar no núcleo.

## Pix

- **BR Code (EMV) de verdade**: estático (chave do tenant, valor, txid,
  nome/cidade do recebedor) e dinâmico (URL da cobrança), com CRC16
  correto e parser que valida o CRC — testado. O QR que o cliente lê é
  um Pix válido no formato; o que falta é a conta que recebe.
- Fluxo: gerar intenção na comanda → QR + copia-e-cola na tela → PSP
  confirma via `POST /webhooks/pix/:provider` com assinatura
  HMAC-SHA256 (`x-signature`) sobre o corpo cru → pagamento registrado +
  evento SSE `payment.updated`. No sandbox, o botão "Simular pagamento"
  faz o papel do webhook; o segredo sandbox documentado vale só para o
  provider `simulated` (provider real exige `PIX_WEBHOOK_SECRET`).
- **Para plugar o real falta**: conta PSP com API Pix (banco ou
  gateway: Efí, Asaas, Mercado Pago, PagBank, Stone…), credenciais
  (certificado mTLS em alguns PSPs), cadastro da URL de webhook e
  conciliação. Aí o provider real cria a cobrança dinâmica no PSP e o
  webhook dele confirma a intenção — o resto do fluxo já existe.

## TEF / cartão

- Interface iniciar/status/cancelar-estornar; simulado aprova ou recusa
  de forma determinística (configurável), gerando NSU e código de
  autorização que ficam gravados no pagamento. Estorno (owner/manager)
  só com a comanda aberta nesta fase.
- **Para plugar o real falta**: contrato com adquirente/TEF (SiTef,
  PayGo, Stone, Cielo, Rede, PagBank), pinpad ou Smart POS homologado e
  o agente local que fala com o terminal (TEF discado/IP roda na rede da
  loja; Smart POS roda o app no próprio terminal). Nada disso é
  simulável de verdade — por isso a interface existe e a integração, não.

## Fiscal (NFC-e / SAT / MFE)

- Documento montado da comanda fechada: itens com NCM/CFOP/CSOSN
  resolvidos de produto → categoria → padrão da config fiscal →
  placeholder documentado (NCM `21069090`, CFOP `5102`, CSOSN `102` —
  **revisar com o contador**, não usar em produção). Emissor simulado
  autoriza, rejeita ou entra em contingência (configurável), gera chave
  de acesso de 44 dígitos com DV válido, protocolo e DANFE simplificado
  (texto/HTML) marcado "SEM VALOR FISCAL". Cancelamento dentro da janela
  configurável (padrão 30 min).
- **Para emitir de verdade falta**: certificado digital A1 da empresa,
  CSC (código de segurança do contribuinte) e credenciamento na SEFAZ do
  estado para NFC-e (SAT/MFE têm equipamento/credenciamento próprios em
  SP/CE), regime tributário e códigos fiscais corretos por produto com o
  contador, e o emissor real (biblioteca SEFAZ ou gateway fiscal tipo
  Focus NFe / NFe.io / PlugNotas). Contingência real segue a regra da UF.

## Impressora ESC/POS

- Fila `print_jobs`: comanda de cozinha/bar/balcão e conta do cliente
  geram texto formatado (32/42/48 colunas) + bytes ESC/POS em base64
  (init, negrito/alinhamento, corte), destino por praça configurável,
  reimpressão e status `queued/printed/failed`.
- **Para imprimir de verdade falta o agente local**: um programinha na
  rede da loja que busca jobs `queued`, manda os bytes para a impressora
  (rede/USB/serial) e marca `printed/failed` via API. Ele não existe
  ainda; no sandbox, "marcar impresso" simula esse agente.

## Delivery (iFood / 99Food / WhatsApp / próprio)

Fase 6: canais externos como adaptadores simulados (webhook HMAC
idempotente + simulador sandbox) e delivery próprio funcional pelo
link público. Contrato, fluxo e o passo a passo para plugar os reais
(credenciamento, OAuth, webhook/polling, WhatsApp Business) estão em
[`delivery-estoque-financeiro.md`](delivery-estoque-financeiro.md).

## O que continua pendente (honesto)

- PostgreSQL real ainda não exercitado neste ambiente (migration 0005 e
  PgStore revisados, testes rodam no MemoryStore): aplicar
  `npm run migrate` num Postgres 16 e repetir o fluxo.
- `simulated` do documento fiscal deriva da integração atual do tenant
  (a tabela não guarda provider); trocar o provider depois muda a flag
  de documentos antigos.
- Estorno TEF após comanda fechada, conciliação Pix, XML fiscal para o
  contador e agente de impressão: fases futuras.
