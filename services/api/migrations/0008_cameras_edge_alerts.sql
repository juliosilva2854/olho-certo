-- Olho Certo — câmeras, zonas, edge local, ocupação e alertas.
-- O edge (mini-PC da loja) só publica EVENTOS (contagem de pessoas
-- por zona/mesa, heartbeat/status de câmera) — nunca vídeo, sem
-- reconhecimento facial. Credencial de câmera NUNCA em claro aqui:
-- cameras guarda host/caminho RTSP + secret_ref (referência ao cofre
-- local do edge); a API rejeita rtspUrl com user:pass@ embutido.
-- Token do edge guardado só como hash SHA-256, como os demais tokens.
-- Toda tabela de negócio tem tenant_id; FKs compostas (tenant_id, id)
-- impedem referências cruzadas entre estabelecimentos.

CREATE TABLE cameras (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  area_id           uuid,
  -- Host[:porta] e caminho do RTSP, SEM credencial (a senha fica no
  -- cofre local do edge, referenciada por secret_ref).
  rtsp_host         text NOT NULL DEFAULT ''
                    CHECK (char_length(rtsp_host) <= 255
                           AND position('@' in rtsp_host) = 0),
  rtsp_path         text NOT NULL DEFAULT '/'
                    CHECK (char_length(rtsp_path) BETWEEN 1 AND 500
                           AND rtsp_path LIKE '/%'),
  secret_ref        text
                    CHECK (secret_ref IS NULL
                           OR char_length(secret_ref) BETWEEN 1 AND 200),
  status            text NOT NULL DEFAULT 'unknown'
                    CHECK (status IN ('online','offline','unknown')),
  -- Última vez que a câmera foi vista online (heartbeat/status).
  last_heartbeat_at timestamptz,
  -- Quando o status atual começou (regra camera_offline).
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, area_id)
    REFERENCES dining_areas (tenant_id, id) ON DELETE SET NULL (area_id)
);
CREATE INDEX cameras_tenant_idx ON cameras (tenant_id, status);

-- Zona: polígono normalizado (0–1) sobre o frame de uma câmera,
-- vinculado a uma mesa. O edge conta pessoas dentro do polígono.
CREATE TABLE camera_zones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  camera_id  uuid NOT NULL,
  table_id   uuid NOT NULL,
  polygon    jsonb NOT NULL
             CHECK (jsonb_typeof(polygon) = 'array'
                    AND jsonb_array_length(polygon) >= 3),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, camera_id)
    REFERENCES cameras (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, table_id)
    REFERENCES dining_tables (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX camera_zones_tenant_camera_idx
  ON camera_zones (tenant_id, camera_id);
CREATE INDEX camera_zones_tenant_table_idx
  ON camera_zones (tenant_id, table_id);

-- Dispositivo edge pareado (mini-PC). Token em claro só na criação.
CREATE TABLE edge_devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  token_hash   text NOT NULL UNIQUE,
  last_seen_at timestamptz,
  version      text CHECK (version IS NULL OR char_length(version) <= 60),
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX edge_devices_tenant_idx
  ON edge_devices (tenant_id, created_at DESC);

-- Eventos de ocupação (contagem por mesa). seq ordena eventos no
-- mesmo instante (relógio do edge/simulador pode empatar).
CREATE TABLE occupancy_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq        bigint GENERATED ALWAYS AS IDENTITY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  table_id   uuid NOT NULL,
  zone_id    uuid,
  camera_id  uuid,
  people     integer NOT NULL CHECK (people BETWEEN 0 AND 1000),
  confidence double precision NOT NULL DEFAULT 1
             CHECK (confidence BETWEEN 0 AND 1),
  source     text NOT NULL CHECK (source IN ('edge','simulated')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id)
    REFERENCES dining_tables (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, zone_id)
    REFERENCES camera_zones (tenant_id, id) ON DELETE SET NULL (zone_id),
  FOREIGN KEY (tenant_id, camera_id)
    REFERENCES cameras (tenant_id, id) ON DELETE SET NULL (camera_id)
);
CREATE INDEX occupancy_events_tenant_table_idx
  ON occupancy_events (tenant_id, table_id, created_at DESC, seq DESC);
CREATE INDEX occupancy_events_tenant_created_idx
  ON occupancy_events (tenant_id, created_at DESC);

-- Regras de alerta por tenant (linha só quando configurado; sem
-- linha vale o default da API). ATENÇÃO: para salao_cheio,
-- threshold_minutes é o PERCENTUAL (1–100) de mesas com gente, não
-- tempo — o nome do campo segue o contrato com o web.
CREATE TABLE alert_rules (
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type              text NOT NULL CHECK (type IN (
                      'mesa_vaga','esperando_atendimento',
                      'esperando_pedido','mesa_ociosa',
                      'conta_pedida_sem_pagamento','camera_offline',
                      'salao_cheio')),
  enabled           boolean NOT NULL DEFAULT true,
  threshold_minutes double precision NOT NULL
                    CHECK (threshold_minutes >= 0
                           AND threshold_minutes <= 10080),
  severity          text NOT NULL DEFAULT 'warning'
                    CHECK (severity IN ('info','warning','critical')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, type),
  CHECK (type <> 'salao_cheio'
         OR threshold_minutes BETWEEN 1 AND 100)
);

-- Alertas gerados pelo motor (src/alerts.ts). Dedupe: no máximo um
-- alerta aberto (active/acknowledged) por tipo+mesa/câmera — o
-- índice único parcial abaixo é a rede de segurança contra corrida
-- (salao_cheio tem table_id/camera_id nulos: um por tenant).
CREATE TABLE alerts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type            text NOT NULL CHECK (type IN (
                    'mesa_vaga','esperando_atendimento',
                    'esperando_pedido','mesa_ociosa',
                    'conta_pedida_sem_pagamento','camera_offline',
                    'salao_cheio')),
  table_id        uuid,
  camera_id       uuid,
  status          text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active','acknowledged','resolved')),
  severity        text NOT NULL DEFAULT 'warning'
                  CHECK (severity IN ('info','warning','critical')),
  message         text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 500),
  acknowledged_by uuid REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  silenced_until  timestamptz,
  resolved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, table_id)
    REFERENCES dining_tables (tenant_id, id) ON DELETE SET NULL (table_id),
  FOREIGN KEY (tenant_id, camera_id)
    REFERENCES cameras (tenant_id, id) ON DELETE SET NULL (camera_id),
  CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);
CREATE UNIQUE INDEX alerts_one_open_per_target
  ON alerts (
    tenant_id, type,
    COALESCE(table_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(camera_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE status IN ('active','acknowledged');
CREATE INDEX alerts_tenant_status_idx
  ON alerts (tenant_id, status, created_at DESC);
