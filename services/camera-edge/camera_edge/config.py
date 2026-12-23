"""Configuração do edge: arquivo JSON + variáveis de ambiente.

Precedência: ambiente > arquivo JSON > padrão. O token do edge e a
URL RTSP com credencial vivem SÓ aqui (config local do mini-PC,
arquivo com permissão restrita) — nunca vão para a API.

Exemplo de arquivo (ver config.example.json):
{
  "api_url": "https://api.exemplo.com",
  "heartbeat_seconds": 30,
  "frame_interval_seconds": 1.0,
  "confirm_frames": 3,
  "min_confidence": 0.4,
  "detector": {"kind": "simulated"},
  "cameras": [{
    "camera_id": "<uuid da câmera na API>",
    "name": "Câmera salão",
    "source": "rtsp://usuario:senha@192.168.0.10:554/stream1",
    "zones": [{
      "zone_id": "<uuid da zona na API>",
      "table_id": "<uuid da mesa>",
      "polygon": [{"x":0.1,"y":0.1},{"x":0.5,"y":0.1},
                  {"x":0.5,"y":0.6},{"x":0.1,"y":0.6}]
    }]
  }]
}
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping

from .zones import Zone


@dataclass
class CameraConfig:
    camera_id: str
    name: str = ""
    # Arquivo de vídeo ou URL RTSP completa (só local). Vazio no
    # modo simulado.
    source: str = ""
    zones: list[Zone] = field(default_factory=list)
    # Cena da fonte simulada: pontos-base das pessoas + roteiro.
    simulated_people: list[tuple[float, float]] = field(
        default_factory=lambda: [(0.3, 0.5), (0.7, 0.5)])
    simulated_schedule: list[tuple[int, int]] | None = None


@dataclass
class EdgeConfig:
    api_url: str = "http://localhost:3333"
    edge_token: str = ""
    heartbeat_seconds: float = 30.0
    frame_interval_seconds: float = 1.0
    confirm_frames: int = 3
    min_confidence: float = 0.4
    detector_kind: str = "simulated"  # simulated | yolo-onnx
    model_path: str = ""
    cameras: list[CameraConfig] = field(default_factory=list)

    def validate(self, *, require_token: bool = True) -> "EdgeConfig":
        if not self.api_url:
            raise ValueError("api_url vazia (OLHO_CERTO_API_URL)")
        if require_token and not self.edge_token:
            raise ValueError(
                "token do edge ausente: defina OLHO_CERTO_EDGE_TOKEN "
                "(gerado ao parear o dispositivo no web/API)")
        if self.heartbeat_seconds <= 0:
            raise ValueError("heartbeat_seconds deve ser > 0")
        if self.frame_interval_seconds < 0:
            raise ValueError("frame_interval_seconds deve ser >= 0")
        if self.confirm_frames < 1:
            raise ValueError("confirm_frames deve ser >= 1")
        if not 0.0 <= self.min_confidence <= 1.0:
            raise ValueError("min_confidence deve estar entre 0 e 1")
        if self.detector_kind not in ("simulated", "yolo-onnx"):
            raise ValueError(
                f"detector.kind desconhecido: {self.detector_kind} "
                "(use simulated ou yolo-onnx)")
        for camera in self.cameras:
            if not camera.camera_id:
                raise ValueError("câmera sem camera_id na config")
        return self


def _camera_from_dict(raw: dict[str, Any]) -> CameraConfig:
    camera_id = raw.get("camera_id") or raw.get("cameraId") or ""
    zones = [Zone.from_dict(z, camera_id=camera_id)
             for z in raw.get("zones", [])]
    simulated = raw.get("simulated") or {}
    people = [
        (float(p[0]), float(p[1]))
        for p in simulated.get("people_points", [(0.3, 0.5), (0.7, 0.5)])
    ]
    schedule = simulated.get("schedule")
    return CameraConfig(
        camera_id=camera_id,
        name=raw.get("name", ""),
        source=raw.get("source", ""),
        zones=zones,
        simulated_people=people,
        simulated_schedule=(
            [(int(s[0]), int(s[1])) for s in schedule]
            if schedule else None),
    )


def config_from_dict(raw: dict[str, Any]) -> EdgeConfig:
    detector = raw.get("detector") or {}
    return EdgeConfig(
        api_url=raw.get("api_url") or raw.get("apiUrl")
        or "http://localhost:3333",
        edge_token=raw.get("edge_token") or raw.get("edgeToken") or "",
        heartbeat_seconds=float(raw.get("heartbeat_seconds", 30.0)),
        frame_interval_seconds=float(
            raw.get("frame_interval_seconds", 1.0)),
        confirm_frames=int(raw.get("confirm_frames", 3)),
        min_confidence=float(raw.get("min_confidence", 0.4)),
        detector_kind=detector.get("kind", "simulated"),
        model_path=detector.get("model_path", ""),
        cameras=[_camera_from_dict(c) for c in raw.get("cameras", [])],
    )


def load_config(
    path: str | Path | None = None,
    env: Mapping[str, str] | None = None,
) -> EdgeConfig:
    """Arquivo JSON (se houver) + overrides de ambiente.

    Ambiente reconhecido:
    - OLHO_CERTO_API_URL, OLHO_CERTO_EDGE_TOKEN
    - OLHO_CERTO_EDGE_CONFIG (caminho do JSON, se path não vier)
    - OLHO_CERTO_EDGE_HEARTBEAT_SECONDS, OLHO_CERTO_EDGE_MODEL
    """
    env = os.environ if env is None else env
    config_path = path or env.get("OLHO_CERTO_EDGE_CONFIG")
    if config_path:
        raw = json.loads(Path(config_path).read_text(encoding="utf-8"))
        config = config_from_dict(raw)
    else:
        config = EdgeConfig()
    if env.get("OLHO_CERTO_API_URL"):
        config.api_url = env["OLHO_CERTO_API_URL"]
    if env.get("OLHO_CERTO_EDGE_TOKEN"):
        config.edge_token = env["OLHO_CERTO_EDGE_TOKEN"]
    if env.get("OLHO_CERTO_EDGE_HEARTBEAT_SECONDS"):
        config.heartbeat_seconds = float(
            env["OLHO_CERTO_EDGE_HEARTBEAT_SECONDS"])
    if env.get("OLHO_CERTO_EDGE_MODEL"):
        config.model_path = env["OLHO_CERTO_EDGE_MODEL"]
        if config.detector_kind == "simulated":
            config.detector_kind = "yolo-onnx"
    return config
