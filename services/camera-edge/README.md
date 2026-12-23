# camera-edge

Serviço local (roda no mini-PC/servidor da loja, via Docker):

1. Descobre/conecta câmeras IP por **ONVIF** e lê o stream **RTSP**
   (substream para análise, main para visualização via MediaMTX/WebRTC).
2. Roda detecção de pessoas (modelo tipo YOLO) e conta pessoas por
   **zona** — cada zona é um polígono desenhado sobre a imagem e vinculado
   a uma mesa do salão.
3. Publica só **eventos** para a API (`mesa 7: 2 pessoas`, `mesa 7: vaga`),
   nunca o vídeo. Sem reconhecimento facial por padrão (LGPD).
4. `alerts.py` é o motor de regras puro que cruza câmera + PDV/KDS e gera
   `mesa_vaga`, `esperando_atendimento`, `esperando_pedido`, `mesa_ociosa`,
   `conta_pedida_sem_pagamento` etc., com tempos configuráveis por loja.

Testes: `python -m pytest services/camera-edge -q`
