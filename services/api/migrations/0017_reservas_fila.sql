-- Olho Certo — reservas e fila de espera (item 3).
--
-- reservation_settings: configuração por estabelecimento (linha
-- opcional; sem linha valem os defaults abaixo, espelhados em
-- src/reservations.ts). O link público de reserva/fila da porta usa
-- public_token_hash (só o hash SHA-256, como QR da mesa/delivery):
-- o token em claro só aparece na resposta da rotação.
--
-- reservations: reserva com data/hora, pessoas, nome/telefone,
-- status pendente/confirmada/sentada/no_show/cancelada, mesa e
-- comanda vinculadas ao sentar, código curto de referência (NÃO é
-- credencial) e hash do token de acompanhamento do cliente.
-- Capacidade: a soma de pessoas das reservas ativas (pendente +
-- confirmada) cuja janela [reserved_at, reserved_at + duração)
-- sobrepõe a janela pedida não passa de capacity_people — a trava
-- é do store (advisory lock por tenant no Postgres), não só da rota.
--
-- waitlist_entries: fila de espera presencial (equipe) e virtual
-- (link/QR da porta). Posição é DERIVADA da ordem de chegada
-- (created_at, id) entre quem está aguardando — não há coluna de
-- posição p/ dessincronizar. Status aguardando/chamado/sentado/
-- cancelado; chamado em called_at.
--
-- guest_notifications: avisos ao cliente (confirmação, lembrete,
-- chamada da fila) pelo adaptador SIMULADO — registrados, nunca
-- enviados de verdade nesta fase (channel='simulated', como os
-- demais adaptadores sandbox). Lembrete nasce 'scheduled' p/
-- scheduled_at e vira 'recorded' quando vence (varredura/leitura).
--
-- FKs compostas (tenant_id, id) impedem referência cruzada entre
-- estabelecimentos, como no restante do schema.

CREATE TABLE reservation_settings (
  tenant_id              uuid PRIMARY KEY
                         REFERENCES tenants(id) ON DELETE CASCADE,
  reservations_enabled   boolean NOT NULL DEFAULT true,
  waitlist_enabled       boolean NOT NULL DEFAULT true,
  -- true: reserva do link público já nasce confirmada; false: nasce
  -- pendente e a equipe confirma/recusa (pendente segura lugar).
  auto_confirm           boolean NOT NULL DEFAULT true,
  -- Pessoas aceitas por janela (janela = duration_minutes).
  capacity_people        integer NOT NULL DEFAULT 40
                         CHECK (capacity_people BETWEEN 1 AND 10000),
  -- Passo da grade de horários oferecida no link público (min).
  slot_minutes           integer NOT NULL DEFAULT 30
                         CHECK (slot_minutes BETWEEN 5 AND 240),
  -- Janela de funcionamento das reservas no fuso abaixo.
  -- closes_at precisa ser depois de opens_at (sem virar madrugada).
  opens_at               text NOT NULL DEFAULT '10:00'
                         CHECK (opens_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  closes_at              text NOT NULL DEFAULT '23:00'
                         CHECK (closes_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone               text NOT NULL DEFAULT 'America/Sao_Paulo'
                         CHECK (char_length(timezone) BETWEEN 1 AND 64),
  min_advance_minutes    integer NOT NULL DEFAULT 60
                         CHECK (min_advance_minutes BETWEEN 0 AND 10080),
  max_advance_days       integer NOT NULL DEFAULT 30
                         CHECK (max_advance_days BETWEEN 1 AND 365),
  duration_minutes       integer NOT NULL DEFAULT 120
                         CHECK (duration_minutes BETWEEN 15 AND 720),
  -- Atraso tolerado antes de poder marcar no_show.
  tolerance_minutes      integer NOT NULL DEFAULT 15
                         CHECK (tolerance_minutes BETWEEN 0 AND 240),
  max_party_size         integer NOT NULL DEFAULT 12
                         CHECK (max_party_size BETWEEN 1 AND 500),
  reminder_minutes_before integer NOT NULL DEFAULT 120
                         CHECK (reminder_minutes_before BETWEEN 0 AND 10080),
  -- Giro médio por mesa p/ estimar a espera da fila (min).
  waitlist_avg_turn_minutes integer NOT NULL DEFAULT 60
                         CHECK (waitlist_avg_turn_minutes BETWEEN 5 AND 720),
  -- Hash do token do link público (interno; nunca exposto).
  public_token_hash      text,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (closes_at > opens_at),
  CHECK (max_party_size <= capacity_people)
);
CREATE UNIQUE INDEX reservation_settings_public_token_idx
  ON reservation_settings (public_token_hash)
  WHERE public_token_hash IS NOT NULL;

CREATE TABLE reservations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reserved_at         timestamptz NOT NULL,
  party_size          integer NOT NULL CHECK (party_size BETWEEN 1 AND 500),
  customer_name       text NOT NULL
                      CHECK (char_length(customer_name) BETWEEN 1 AND 120),
  -- Só dígitos (normalizePhone), como customers.phone.
  phone               text NOT NULL CHECK (phone ~ '^[0-9]{8,15}$'),
  status              text NOT NULL DEFAULT 'pendente'
                      CHECK (status IN ('pendente', 'confirmada',
                                        'sentada', 'no_show',
                                        'cancelada')),
  table_id            uuid,
  order_id            uuid,
  -- Código curto de referência (ex.: R-7K2P9Q); não abre nada sozinho.
  code                text NOT NULL
                      CHECK (char_length(code) BETWEEN 4 AND 20),
  -- Hash do token de acompanhamento (interno; nunca exposto).
  tracking_token_hash text,
  notes               text NOT NULL DEFAULT ''
                      CHECK (char_length(notes) <= 500),
  source              text NOT NULL DEFAULT 'staff'
                      CHECK (source IN ('public', 'staff')),
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at        timestamptz,
  seated_at           timestamptz,
  cancelled_at        timestamptz,
  no_show_at          timestamptz,
  cancel_reason       text CHECK (cancel_reason IS NULL OR
                                  char_length(cancel_reason) <= 500),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id)
    REFERENCES dining_tables (tenant_id, id) ON DELETE SET NULL (table_id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE SET NULL (order_id)
);
CREATE INDEX reservations_tenant_time_idx
  ON reservations (tenant_id, reserved_at);
CREATE INDEX reservations_tenant_status_idx
  ON reservations (tenant_id, status, reserved_at);
CREATE UNIQUE INDEX reservations_tracking_idx
  ON reservations (tracking_token_hash)
  WHERE tracking_token_hash IS NOT NULL;
-- Mesma pessoa, mesmo horário, reserva ativa: duplicidade do link
-- público (a rota devolve 409 amigável; isto é a rede de segurança).
CREATE UNIQUE INDEX reservations_active_phone_time_idx
  ON reservations (tenant_id, phone, reserved_at)
  WHERE status IN ('pendente', 'confirmada');

CREATE TABLE waitlist_entries (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_name       text NOT NULL
                      CHECK (char_length(customer_name) BETWEEN 1 AND 120),
  -- Obrigatório no link público; equipe pode anotar sem telefone.
  phone               text CHECK (phone IS NULL OR phone ~ '^[0-9]{8,15}$'),
  party_size          integer NOT NULL CHECK (party_size BETWEEN 1 AND 500),
  status              text NOT NULL DEFAULT 'aguardando'
                      CHECK (status IN ('aguardando', 'chamado',
                                        'sentado', 'cancelado')),
  source              text NOT NULL DEFAULT 'staff'
                      CHECK (source IN ('public', 'staff')),
  code                text NOT NULL
                      CHECK (char_length(code) BETWEEN 4 AND 20),
  tracking_token_hash text,
  table_id            uuid,
  order_id            uuid,
  notes               text NOT NULL DEFAULT ''
                      CHECK (char_length(notes) <= 500),
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  called_at           timestamptz,
  seated_at           timestamptz,
  cancelled_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id)
    REFERENCES dining_tables (tenant_id, id) ON DELETE SET NULL (table_id),
  FOREIGN KEY (tenant_id, order_id)
    REFERENCES orders (tenant_id, id) ON DELETE SET NULL (order_id)
);
CREATE INDEX waitlist_tenant_status_idx
  ON waitlist_entries (tenant_id, status, created_at);
CREATE UNIQUE INDEX waitlist_tracking_idx
  ON waitlist_entries (tracking_token_hash)
  WHERE tracking_token_hash IS NOT NULL;
-- Um lugar ativo por telefone na fila (link público).
CREATE UNIQUE INDEX waitlist_active_phone_idx
  ON waitlist_entries (tenant_id, phone)
  WHERE phone IS NOT NULL AND status IN ('aguardando', 'chamado');

CREATE TABLE guest_notifications (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  reservation_id    uuid,
  waitlist_entry_id uuid,
  kind              text NOT NULL
                    CHECK (kind IN ('confirmation', 'reminder', 'called')),
  -- Adaptador simulado: registrado, nunca enviado de verdade.
  channel           text NOT NULL DEFAULT 'simulated'
                    CHECK (channel = 'simulated'),
  status            text NOT NULL DEFAULT 'recorded'
                    CHECK (status IN ('scheduled', 'recorded', 'cancelled')),
  phone             text CHECK (phone IS NULL OR phone ~ '^[0-9]{8,15}$'),
  message           text NOT NULL CHECK (char_length(message) <= 1000),
  scheduled_at      timestamptz,
  recorded_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, reservation_id)
    REFERENCES reservations (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, waitlist_entry_id)
    REFERENCES waitlist_entries (tenant_id, id) ON DELETE CASCADE,
  CHECK (reservation_id IS NOT NULL OR waitlist_entry_id IS NOT NULL)
);
CREATE INDEX guest_notifications_tenant_idx
  ON guest_notifications (tenant_id, created_at DESC);
CREATE INDEX guest_notifications_due_idx
  ON guest_notifications (tenant_id, scheduled_at)
  WHERE status = 'scheduled';
