# Câmera e alertas — Fase 5

O diferencial do Olho Certo: cruzar o que a câmera vê no salão com o estado
real do PDV/KDS para avisar a equipe antes de o cliente reclamar.

## Arquitetura

```
Câmeras IP (RTSP) ──► mini-PC na loja (camera-edge, Python)
                         │  detecta pessoas por zona de mesa
                         │  (só eventos sobem — nunca o vídeo)
                         ▼
                    API Olho Certo ──► motor de alertas (regras)
                         │                    │ SSE
                         ▼                    ▼
                    PostgreSQL        Telas: central de alertas,
                                      PDV (mesa pulsa), dashboard
```

- **Edge local** (`services/camera-edge`): roda na rede do cliente, lê as
  câmeras por RTSP (OpenCV opcional), conta pessoas dentro do polígono de
  cada mesa com histerese (não oscila) e envia só ocupação/heartbeat,
  autenticado por token de pareamento (guardado como hash no servidor).
- **Servidor**: guarda câmeras, zonas, ocupação, regras e alertas; avalia as
  regras a cada evento e numa varredura periódica (`ALERT_SCAN_SECONDS`).
- **Web**: tela Câmeras e Alertas (central ao vivo, ocupação por mesa,
  editor de zonas, pareamento, regras, simulador sandbox), badge no menu,
  indicador no mapa do PDV e card no dashboard.

## Regras de alerta (configuráveis por estabelecimento)

| Tipo | Dispara quando | Padrão |
|---|---|---|
| `esperando_atendimento` | gente na mesa sem comanda aberta | 5 min, atenção |
| `esperando_pedido` | item pendente/preparando no KDS | 15 min, atenção |
| `mesa_vaga` | zona livre mas mesa consta ocupada/comanda aberta | 10 min, info |
| `mesa_ociosa` | comanda aberta sem consumo novo, com gente | 30 min, info |
| `conta_pedida_sem_pagamento` | conta pedida e não paga | 5 min, atenção |
| `camera_offline` | câmera sem heartbeat/offline | 3 min, crítico |
| `salao_cheio` | % de mesas com gente (limiar = percentual) | 90%, info |

Um alerta ativo por tipo+mesa (sem spam); resolve sozinho quando a condição
some; a equipe pode reconhecer e silenciar por 15/30/60 min.

## Privacidade / LGPD

- O vídeo **não sai da rede do cliente** e não é gravado por padrão.
- Para a nuvem sobem apenas eventos: "mesa 7, 2 pessoas, confiança 0,9".
- **Sem reconhecimento facial** — contagem de pessoas, não identificação.
- Credencial de câmera nunca fica em texto claro: cadastre host/caminho e
  uma referência de segredo (`secretRef`); a senha real fica no mini-PC.
- Informe clientes e equipe sobre o monitoramento (placa/aviso) e registre a
  base legal com o responsável pelo estabelecimento.

## Instalação no cliente (resumo)

1. Mini-PC ou servidor local na mesma rede das câmeras.
2. No Olho Certo: cadastrar câmeras, desenhar as zonas por mesa e parear o
   edge (token mostrado uma vez).
3. Instalar o `camera-edge` (ver `services/camera-edge/README.md`),
   configurar `OLHO_CERTO_API_URL`, `OLHO_CERTO_EDGE_TOKEN` e o arquivo de
   câmeras/zonas; subir como serviço (systemd).
4. MediaMTX é opcional, para redistribuir o stream localmente se um dia a
   tela precisar mostrar imagem (hoje o editor de zonas usa placeholder ou
   URL de snapshot informada manualmente).

Sem hardware, o **simulador sandbox** da tela ocupa/libera mesas e
derruba/religa câmeras para demonstrar os alertas (origem sempre marcada
como simulada).

## O que falta para hardware real

- Validar contra câmera IP RTSP/ONVIF de verdade (descoberta ONVIF não
  implementada; cadastro é manual).
- Modelo de detecção real (adaptador YOLO/ONNX existe, sem letterbox/NMS e
  sem validação com modelo/câmera reais) e calibração por ângulo de câmera.
- Rodar migrations e o fluxo contra PostgreSQL 16 real.
- Política de retenção/poda de `occupancy_events`.
