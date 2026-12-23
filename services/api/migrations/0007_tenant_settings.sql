-- Olho Certo — customização do tenant e preferências do usuário.
-- tenant_settings: identidade/aparência do estabelecimento (nome de
-- exibição, logo, cor de acento, tema/densidade padrão) e regras de
-- atendimento exibidas no cardápio QR (taxa de serviço, gorjeta
-- sugerida, mensagem). Linha é opcional: sem linha, a API devolve os
-- defaults abaixo (display_name = nome do tenant). user_preferences:
-- tema/densidade/sidebar por usuário, valem em qualquer tenant;
-- também opcional (defaults na API). Enums são texto + CHECK, como
-- nas demais tabelas; a API valida os mesmos valores com zod estrito.

CREATE TABLE tenant_settings (
  tenant_id            uuid PRIMARY KEY
                       REFERENCES tenants(id) ON DELETE CASCADE,
  -- Nome exibido no app/cardápio QR; NULL = usa tenants.name.
  display_name         text
                       CHECK (display_name IS NULL OR
                              char_length(display_name) BETWEEN 1 AND 80),
  -- URL pública da logo (upload/hosting fora desta fase); só http(s).
  logo_url             text
                       CHECK (logo_url IS NULL OR
                              (char_length(logo_url) <= 500 AND
                               (logo_url LIKE 'http://%' OR
                                logo_url LIKE 'https://%'))),
  -- Cor de acento da marca do tenant (paleta fechada, ver
  -- docs/ux-referencias.md); 'verde' é o verde "certo" padrão.
  accent_color         text NOT NULL DEFAULT 'verde'
                       CHECK (accent_color IN ('verde','oliva','terracota',
                         'ambar','azul','roxo','rosa','grafite')),
  -- Tema padrão do estabelecimento; preferência do usuário vence.
  default_theme        text NOT NULL DEFAULT 'auto'
                       CHECK (default_theme IN ('light','dark','auto')),
  density              text NOT NULL DEFAULT 'comfortable'
                       CHECK (density IN ('comfortable','compact')),
  -- Taxa de serviço padrão (%); aceita decimal (ex.: 10.5).
  service_fee_percent  numeric NOT NULL DEFAULT 10
                       CHECK (service_fee_percent BETWEEN 0 AND 30),
  -- Mensagem curta exibida no cardápio QR público.
  qr_message           text
                       CHECK (qr_message IS NULL OR
                              char_length(qr_message) <= 280),
  -- Se a taxa de serviço aparece discriminada p/ o cliente no QR.
  show_service_fee     boolean NOT NULL DEFAULT true,
  -- Gorjeta sugerida (%); NULL = não sugerir.
  suggested_tip_percent integer
                       CHECK (suggested_tip_percent IS NULL OR
                              suggested_tip_percent BETWEEN 0 AND 50),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_preferences (
  user_id           uuid PRIMARY KEY
                    REFERENCES users(id) ON DELETE CASCADE,
  theme             text NOT NULL DEFAULT 'auto'
                    CHECK (theme IN ('light','dark','auto')),
  -- NULL = herda a densidade do estabelecimento.
  density           text
                    CHECK (density IS NULL OR
                           density IN ('comfortable','compact')),
  sidebar_collapsed boolean NOT NULL DEFAULT false,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
