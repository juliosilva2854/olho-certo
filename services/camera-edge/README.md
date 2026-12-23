# camera-edge

Serviço local que roda no **mini-PC/servidor da loja** e transforma
câmeras IP em eventos de ocupação para a API do Olho Certo:

1. Lê o stream **RTSP** das câmeras (substream para análise) ou um
   arquivo de vídeo, via OpenCV (dependência opcional).
2. Roda detecção de **pessoas** (adaptador YOLO/ONNX opcional) e
   conta pessoas por **zona** — cada zona é um polígono normalizado
   (0–1) desenhado sobre a imagem e vinculado a uma mesa do salão.
   A contagem passa por suavização/histerese (valor novo só vale
   após se repetir por alguns frames), então não oscila.
3. Publica **só eventos** para a API (`POST /edge/occupancy`,
   `/edge/heartbeat`, `/edge/camera-status`, header `x-edge-token`),
   nunca o vídeo. Quem cruza ocupação + PDV/KDS e gera os alertas
   (`mesa_vaga`, `esperando_atendimento`, `esperando_pedido`,
   `mesa_ociosa`, `conta_pedida_sem_pagamento`, `camera_offline`,
   `salao_cheio`) é o motor no servidor (`services/api/src/alerts.ts`).

Sem câmera/hardware, o **modo simulado** roda o mesmo laço com uma
cena sintética determinística — é o jeito de testar a integração
ponta a ponta e de demonstrar sem instalar nada (só stdlib).

## Privacidade / LGPD

- **Só eventos sobem**: contagem de pessoas por zona/mesa, confiança
  e heartbeat/status de câmera. Nenhum frame, foto ou vídeo sai da
  loja por este serviço.
- **Sem reconhecimento facial** e sem identificação de pessoas: o
  detector devolve posição (ponto dos pés) + confiança, nada além.
- **Sem gravação por padrão**: os frames vivem só em memória durante
  a análise; nada é salvo em disco.
- A **senha das câmeras** fica só na config local do mini-PC (URL
  RTSP completa) — a API guarda host/caminho + `secretRef` e rejeita
  credencial embutida. O **token do edge** também é local (env ou
  config com permissão restrita) e pode ser revogado na API a
  qualquer momento.
- Mesmo assim, contagem de pessoas em imagem de câmera é dado
  pessoal no contexto da loja: avise clientes/equipe (placa de
  monitoramento), restrinja quem acessa o mini-PC e as câmeras, e
  documente a finalidade (gestão do salão) na política de privacidade
  do estabelecimento.

## Instalação no mini-PC

Pré-requisitos: Python 3.11+ e acesso de rede local às câmeras +
saída HTTPS para a API (nenhuma porta de entrada precisa abrir).

```bash
# 1. Copie a pasta services/camera-edge para o mini-PC e entre nela
cd camera-edge
python3 -m venv .venv && . .venv/bin/activate

# 2. (Opcional, só p/ câmera real) OpenCV + ONNX Runtime + numpy
pip install -r requirements-optional.txt

# 3. Pareie o dispositivo no web/API (owner/manager):
#    POST /tenants/:tenantId/edge-devices { "name": "Mini-PC salão" }
#    O token aparece UMA vez na resposta. Guarde no ambiente:
export OLHO_CERTO_API_URL="https://api.seu-dominio.com"
export OLHO_CERTO_EDGE_TOKEN="oc_edge_..."

# 4. Config: copie o exemplo e preencha camera_id/zone_id/table_id
#    (UUIDs do cadastro na API/web) + a URL RTSP local de cada câmera
cp config.example.json config.json
chmod 600 config.json   # tem senha de câmera dentro

# 5. Teste sem câmera (cena simulada contra a API real)
python -m camera_edge --config config.json --simulate --iterations 30

# 6. Rode de verdade
python -m camera_edge --config config.json
```

Para rodar como serviço (systemd), um unit simples basta — ajuste
usuário/caminhos e ponha o token num `EnvironmentFile` com
permissão `600`:

```ini
[Unit]
Description=Olho Certo camera-edge
After=network-online.target

[Service]
WorkingDirectory=/opt/olho-certo/camera-edge
EnvironmentFile=/etc/olho-certo/camera-edge.env
ExecStart=/opt/olho-certo/camera-edge/.venv/bin/python -m camera_edge --config /etc/olho-certo/config.json
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

### Rede local e MediaMTX (opcional)

- Câmeras e mini-PC na **mesma rede local** (de preferência VLAN
  separada, sem acesso da internet às câmeras). O edge só faz
  conexões de saída: RTSP para as câmeras na LAN e HTTPS para a API.
- Use o **substream** da câmera (resolução menor) para a análise —
  contagem de pessoas não precisa de 4K e o mini-PC agradece.
- **MediaMTX** (já previsto no `docker-compose.yml` da raiz) é
  opcional: ele recebe o RTSP das câmeras e redistribui
  (RTSP/WebRTC/HLS) sem expor a câmera — útil se o web for mostrar
  vídeo ao vivo um dia, ou para o edge ler de um ponto único
  (`rtsp://localhost:8554/cam-salao`) em vez de conectar em cada
  câmera. Para só contar pessoas, o edge pode ler direto da câmera.
- Descoberta ONVIF automática **não** está implementada: cadastre a
  câmera na API (host/caminho/`secretRef`) e replique a URL completa
  na config local.

### Detector YOLO/ONNX (opcional)

O adaptador `YoloOnnxDetector` roda um modelo YOLO exportado em
ONNX com `onnxruntime` + `numpy` (CPU). **Nenhum modelo é baixado**:
exporte o seu (ex.: `yolov8n.onnx`) e aponte na config
(`detector: {"kind": "yolo-onnx", "model_path": "..."}`) ou via
`OLHO_CERTO_EDGE_MODEL`. Limitações honestas desta fase: resize sem
letterbox, sem NMS (caixa duplicada pode contar 2×; a histerese por
zona reduz o efeito) e **não validado com modelo/câmera reais** —
valide a contagem na sua cena (ângulo, luz, oclusão) antes de
confiar nos alertas. Sem as libs/modelo, o erro é claro na partida
e o modo `--simulate` continua funcionando.

## Configuração

Arquivo JSON (ver `config.example.json`) + variáveis de ambiente
(ambiente vence o arquivo):

| Env | Para quê |
|---|---|
| `OLHO_CERTO_API_URL` | base da API (ex.: `https://api.exemplo.com`) |
| `OLHO_CERTO_EDGE_TOKEN` | token do pareamento (`oc_edge_...`) |
| `OLHO_CERTO_EDGE_CONFIG` | caminho do JSON (se não usar `--config`) |
| `OLHO_CERTO_EDGE_HEARTBEAT_SECONDS` | intervalo do heartbeat |
| `OLHO_CERTO_EDGE_MODEL` | caminho do `.onnx` (liga o detector YOLO) |

No JSON: `heartbeat_seconds` (30), `frame_interval_seconds` (1.0),
`confirm_frames` (3, histerese), `min_confidence` (0.4),
`detector.kind` (`simulated`|`yolo-onnx`) e `cameras[]` com
`camera_id`, `source` (arquivo ou URL RTSP local), `zones[]`
(`zone_id`, `table_id`, `polygon` normalizado) e, para o modo
simulado, `simulated.people_points`/`simulated.schedule`
(roteiro `[[tick, pessoas], ...]`).

CLI:

```bash
python -m camera_edge --simulate --dry-run --iterations 12  # demo local
python -m camera_edge --config config.json --simulate       # simulado x API
python -m camera_edge --config config.json                  # câmera real
```

`--dry-run` imprime o que enviaria, sem rede nem token. O cliente
HTTP usa só a stdlib (`urllib`), com retry e backoff exponencial em
erro de rede/5xx/429 (401/403 é erro de configuração: o processo
encerra com mensagem clara em vez de martelar a API).

## Estrutura

```
camera_edge/
  client.py     cliente da API (urllib, x-edge-token, retry/backoff)
  config.py     config JSON + env (token/RTSP só locais)
  detectors.py  Detector plugável: simulado + adaptador YOLO/ONNX
  sources.py    fontes plugáveis: simulada determinística,
                arquivo/RTSP via OpenCV (import opcional)
  geometry.py   ponto-no-polígono normalizado
  zones.py      contagem por zona + suavização/histerese
  edge.py       laço principal + CLI (python -m camera_edge)
alerts.py       regras puras legadas (referência; o motor
                autoritativo é services/api/src/alerts.ts)
config.example.json
requirements-optional.txt   OpenCV/ONNX/numpy (só câmera real)
test_*.py       unittest, sem dependências
```

## Testes

```bash
cd services/camera-edge
python3 -m unittest discover -s . -v
```

Cobrem polígono (dentro/fora/borda/côncavo), contagem e histerese
(oscilação não publica), cliente contra servidor falso local
(contrato `/edge/*`, retry/backoff, sem retry em 401), config
(JSON+env) e o pipeline simulado determinístico publicando só
mudanças confirmadas.
