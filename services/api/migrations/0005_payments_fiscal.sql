-- Olho Certo — fase 4: pagamentos (Pix/TEF) e fiscal como adaptadores
-- plugáveis por tenant, com provedores SIMULADOS/sandbox nesta fase.
-- NENHUM segredo em claro: tenant_integrations guarda só secret_ref
-- (referência p/ cofre/variável externa, ex.: "vault:pix/acme" ou
-- "env:PIX_ACME_SECRET"); o segredo em si nunca entra no banco/repo.
-- Dinheiro em centavos inteiros. FKs compostas (tenant_id, id) impedem
-- referências cruzadas entre estabelecimentos.

CREATE TABLE tenant_integrations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type       text NOT NULL CHECK (type IN ('pix','tef','fiscal','printer')),
  -- Nome do adaptador: 'simulated'/'static'/'escpos' (sandbox) hoje;
  -- provedores reais entram depois sem mudar o contrato.
  provider   text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 60),
  enabled    boolean NOT NULL DEFAULT false,
  -- Config NÃO sensível (chave Pix pública, CNPJ, regime, estações...).
  config     jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Só a referência do segredo; nunca o segredo em claro.
  secret_ref text CHECK (secret_ref IS NULL
                         OR char_length(secret_ref) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, type),
  UNIQUE (tenant_id, id)
);

CREATE TABLE payment_intents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id       uuid NOT NULL,
  method         text NOT NULL CHECK (method IN ('pix','card')),
  amount_cents   integer NOT NULL CHECK (amount_cents > 0),
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','paid','expired',
                                   'cancelled','failed')),
  provider       text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 60),
  -- Id da cobrança/transação no provedor (webhook casa por aqui).
  external_id    text CHECK (external_id IS NULL
                             OR char_length(external_id) <= 200),
  txid           text CHECK (txid IS NULL OR char_length(txid) <= 35),
  -- BR Code Pix copia-e-cola (quando method = 'pix').
  payload        text,
  expires_at     timestamptz,
  paid_at        timestamptz,
  refunded_at    timestamptz,
  nsu            text CHECK (nsu IS NULL OR char_length(nsu) <= 60),
  auth_code      text CHECK (auth_code IS NULL
                             OR char_length(auth_code) <= 60),
  failure_reason text CHECK (failure_reason IS NULL
                             OR char_length(failure_reason) <= 500),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE
);
-- Um external_id por provedor (idempotência do webhook); NULLs livres.
CREATE UNIQUE INDEX payment_intents_provider_external_key
  ON payment_intents (provider, external_id)
  WHERE external_id IS NOT NULL;
CREATE INDEX payment_intents_tenant_order_idx
  ON payment_intents (tenant_id, order_id, created_at);
CREATE INDEX payment_intents_tenant_status_idx
  ON payment_intents (tenant_id, status, created_at);

CREATE TABLE fiscal_documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id     uuid NOT NULL,
  type         text NOT NULL CHECK (type IN ('nfce','sat','mfe')),
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','authorized','rejected',
                                 'cancelled','contingency')),
  access_key   text CHECK (access_key IS NULL
                           OR access_key ~ '^[0-9]{44}$'),
  protocol     text CHECK (protocol IS NULL
                           OR char_length(protocol) <= 60),
  -- Referência do XML (caminho/URL/cofre), não o XML embutido.
  xml_ref      text CHECK (xml_ref IS NULL
                           OR char_length(xml_ref) <= 500),
  reason       text CHECK (reason IS NULL
                           OR char_length(reason) <= 500),
  total_cents  integer NOT NULL CHECK (total_cents >= 0),
  -- Snapshot dos itens emitidos (nome/qtd/preço/NCM/CFOP/CSOSN).
  items        jsonb NOT NULL DEFAULT '[]'::jsonb,
  danfe_text   text,
  issued_at    timestamptz,
  cancelled_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX fiscal_documents_tenant_order_idx
  ON fiscal_documents (tenant_id, order_id, created_at);
CREATE INDEX fiscal_documents_tenant_status_idx
  ON fiscal_documents (tenant_id, status, created_at);

CREATE TABLE print_jobs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id       uuid,
  kind           text NOT NULL
                 CHECK (kind IN ('kitchen','bar','counter','bill')),
  -- Nome/endereço da impressora de destino (ou simulada/sandbox).
  destination    text NOT NULL CHECK (char_length(destination) BETWEEN 1 AND 200),
  status         text NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued','printed','failed')),
  content_text   text NOT NULL,
  -- Bytes ESC/POS em base64 p/ o agente de impressão local.
  content_base64 text NOT NULL,
  printed_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE SET NULL (order_id)
);
CREATE INDEX print_jobs_tenant_status_idx
  ON print_jobs (tenant_id, status, created_at);
CREATE INDEX print_jobs_tenant_order_idx
  ON print_jobs (tenant_id, order_id, created_at)
  WHERE order_id IS NOT NULL;

-- Classificação fiscal no catálogo (herdada categoria -> produto) e
-- snapshot no item da comanda (não muda se o catálogo mudar depois).
ALTER TABLE categories
  ADD COLUMN ncm   text CHECK (ncm IS NULL OR ncm ~ '^[0-9]{8}$'),
  ADD COLUMN cfop  text CHECK (cfop IS NULL OR cfop ~ '^[0-9]{4}$'),
  ADD COLUMN csosn text CHECK (csosn IS NULL OR csosn ~ '^[0-9]{3}$');
ALTER TABLE products
  ADD COLUMN ncm   text CHECK (ncm IS NULL OR ncm ~ '^[0-9]{8}$'),
  ADD COLUMN cfop  text CHECK (cfop IS NULL OR cfop ~ '^[0-9]{4}$'),
  ADD COLUMN csosn text CHECK (csosn IS NULL OR csosn ~ '^[0-9]{3}$');
ALTER TABLE order_items
  ADD COLUMN ncm   text CHECK (ncm IS NULL OR ncm ~ '^[0-9]{8}$'),
  ADD COLUMN cfop  text CHECK (cfop IS NULL OR cfop ~ '^[0-9]{4}$'),
  ADD COLUMN csosn text CHECK (csosn IS NULL OR csosn ~ '^[0-9]{3}$');

-- Pagamento registrado pode vir de um intent (Pix/TEF confirmado) e
-- pode ser estornado (reversed_at): resumo de caixa e paidCents
-- ignoram pagamentos estornados.
ALTER TABLE payments
  ADD COLUMN provider          text
             CHECK (provider IS NULL OR char_length(provider) <= 60),
  ADD COLUMN external_id       text
             CHECK (external_id IS NULL OR char_length(external_id) <= 200),
  ADD COLUMN nsu               text
             CHECK (nsu IS NULL OR char_length(nsu) <= 60),
  ADD COLUMN auth_code         text
             CHECK (auth_code IS NULL OR char_length(auth_code) <= 60),
  ADD COLUMN payment_intent_id uuid,
  ADD COLUMN reversed_at       timestamptz,
  ADD FOREIGN KEY (tenant_id, payment_intent_id)
      REFERENCES payment_intents (tenant_id, id)
      ON DELETE SET NULL (payment_intent_id);
CREATE INDEX payments_intent_idx
  ON payments (tenant_id, payment_intent_id)
  WHERE payment_intent_id IS NOT NULL;
