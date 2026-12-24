-- Olho Certo — offline-first (PWA): deduplicação de operações do
-- cliente (fila local do PDV sincronizada quando a conexão volta).
--
-- Cada operação criada offline carrega um client_operation_id (UUID
-- gerado no aparelho). O servidor "reivindica" a operação inserindo
-- esta linha (status 'processing') ANTES de executar o efeito; o
-- UNIQUE (tenant_id, client_operation_id) é a trava: reenvio do
-- mesmo id nunca executa de novo — devolve o resultado original
-- (status 'applied' + result, ou 'rejected' + error, p/ revisão
-- humana no aparelho). payload_hash detecta reuso do id com outro
-- conteúdo (bug do cliente) em vez de devolver resultado alheio.
--
-- 'processing' travado (API caiu entre reivindicar e concluir) NÃO
-- é reexecutado automaticamente: o efeito pode ou não ter
-- acontecido, e duplicar venda/pagamento é pior que pedir revisão.
-- A sincronização responde 'in_progress' e o aparelho mantém a
-- operação pendente e visível no painel.
--
-- result guarda só o objeto público já devolvido ao cliente (ids da
-- comanda/item) — nenhum segredo/token. A linha também serve de
-- mapa comanda-local -> comanda-do-servidor: operações seguintes da
-- fila referenciam a abertura offline pelo client_operation_id dela.
CREATE TABLE client_operations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Quem sincronizou (pode ser outro membro do terminal, não quem
  -- lançou offline; o autor original vai na auditoria da operação).
  user_id             uuid REFERENCES users(id) ON DELETE SET NULL,
  client_operation_id uuid NOT NULL,
  kind                text NOT NULL CHECK (kind IN (
                        'order.create', 'order.add_item',
                        'order.request_bill', 'order.close')),
  payload_hash        text NOT NULL,
  status              text NOT NULL DEFAULT 'processing'
                      CHECK (status IN ('processing', 'applied', 'rejected')),
  result              jsonb,
  error               jsonb,
  client_created_at   timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz,
  UNIQUE (tenant_id, client_operation_id)
);
CREATE INDEX client_operations_tenant_created_idx
  ON client_operations (tenant_id, created_at DESC);
