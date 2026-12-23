"""Laço principal do edge + CLI.

Por câmera: fonte de frames -> detector de pessoas -> contagem por
zona com histerese -> publica SÓ mudanças confirmadas de ocupação
para a API. Heartbeat periódico reporta versão + status das
câmeras; queda de stream vira camera-status offline (e online na
volta). Nenhum vídeo sai da loja.

CLI (na pasta services/camera-edge):
    python -m camera_edge --simulate --dry-run --iterations 12
    OLHO_CERTO_EDGE_TOKEN=oc_edge_... \
      python -m camera_edge --config config.json
    OLHO_CERTO_EDGE_TOKEN=oc_edge_... \
      python -m camera_edge --config config.json --simulate
"""
from __future__ import annotations

import argparse
import sys
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from .client import VERSION, ApiClient, ApiError
from .config import CameraConfig, EdgeConfig, load_config
from .detectors import Detector, SimulatedDetector, YoloOnnxDetector
from .geometry import Point, point_in_polygon
from .sources import OpenCvFrameSource, SimulatedFrameSource
from .zones import Zone, ZoneTracker


class NullClient:
    """Cliente do --dry-run: imprime o que enviaria, sem rede."""

    def __init__(self, log: Callable[[str], None] = print) -> None:
        self._log = log
        self.sent: list[tuple[str, dict[str, Any]]] = []

    def heartbeat(self, cameras=None, *, version=VERSION):
        self.sent.append(("heartbeat", {"cameras": cameras or []}))
        self._log(f"[dry-run] heartbeat cameras={cameras or []}")
        return {"ok": True}

    def send_occupancy(self, *, people, zone_id=None, table_id=None,
                       confidence=None):
        payload = {"people": people, "zoneId": zone_id,
                   "tableId": table_id, "confidence": confidence}
        self.sent.append(("occupancy", payload))
        self._log(f"[dry-run] ocupação {payload}")
        return {"ok": True}

    def camera_status(self, camera_id, status):
        self.sent.append(("camera-status",
                          {"cameraId": camera_id, "status": status}))
        self._log(f"[dry-run] câmera {camera_id} -> {status}")
        return {"ok": True}


@dataclass
class _CameraRuntime:
    config: CameraConfig
    source: Any
    tracker: ZoneTracker
    status: str = "unknown"


@dataclass
class EdgeStats:
    iterations: int = 0
    heartbeats: int = 0
    occupancy_sent: int = 0
    camera_status_sent: int = 0


def _build_detector(config: EdgeConfig, simulate: bool) -> Detector:
    if simulate or config.detector_kind == "simulated":
        return SimulatedDetector()
    return YoloOnnxDetector(config.model_path)


def _build_source(camera: CameraConfig, simulate: bool):
    if simulate:
        return SimulatedFrameSource(
            camera.camera_id,
            people_points=camera.simulated_people,
            schedule=camera.simulated_schedule)
    return OpenCvFrameSource(camera.camera_id, camera.source)


def _next_frame(runtime: _CameraRuntime, timestamp: float):
    source = runtime.source
    if isinstance(source, SimulatedFrameSource):
        return source.next_frame(timestamp)
    return source.read(timestamp)  # OpenCvFrameSource: None = caiu


def run_edge(
    config: EdgeConfig,
    client: Any,
    *,
    simulate: bool = False,
    iterations: int | None = None,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
    log: Callable[[str], None] = print,
) -> EdgeStats:
    """Roda o laço do edge. iterations=None roda até Ctrl+C.

    Erro de autenticação (401/403) é fatal (token errado/revogado ou
    tenant suspenso: repetir não resolve). Demais erros de rede já
    passaram pelo retry do cliente; aqui só logam e o laço segue —
    o próximo heartbeat/ocupação tenta de novo.
    """
    detector = _build_detector(config, simulate)
    runtimes = [
        _CameraRuntime(
            config=camera,
            source=_build_source(camera, simulate),
            tracker=ZoneTracker(
                camera.zones,
                confirm_frames=config.confirm_frames,
                min_confidence=config.min_confidence))
        for camera in config.cameras
    ]
    if not runtimes:
        log("aviso: nenhuma câmera na config; só heartbeat será enviado")
    stats = EdgeStats()
    last_heartbeat: float | None = None

    def call(fn: Callable[[], Any], what: str) -> bool:
        try:
            fn()
            return True
        except ApiError as exc:
            if exc.status in (401, 403):
                raise
            log(f"erro ao enviar {what}: {exc}")
            return False
        except Exception as exc:  # rede após retries etc.
            log(f"erro ao enviar {what}: {exc}")
            return False

    while iterations is None or stats.iterations < iterations:
        now = clock()
        if (last_heartbeat is None
                or now - last_heartbeat >= config.heartbeat_seconds):
            cameras = [
                {"cameraId": r.config.camera_id, "status": r.status}
                for r in runtimes
            ]
            if call(lambda: client.heartbeat(cameras), "heartbeat"):
                stats.heartbeats += 1
            last_heartbeat = now

        for runtime in runtimes:
            camera = runtime.config
            try:
                frame = _next_frame(runtime, now)
            except Exception as exc:
                log(f"câmera {camera.camera_id}: fonte falhou ({exc})")
                frame = None
            if frame is None:
                if runtime.status != "offline":
                    runtime.status = "offline"
                    if call(lambda: client.camera_status(
                            camera.camera_id, "offline"),
                            "camera-status offline"):
                        stats.camera_status_sent += 1
                # Fecha p/ reabrir (reconectar) na próxima volta.
                close = getattr(runtime.source, "close", None)
                if close:
                    close()
                continue
            if runtime.status != "online":
                runtime.status = "online"
                if call(lambda: client.camera_status(
                        camera.camera_id, "online"),
                        "camera-status online"):
                    stats.camera_status_sent += 1

            detections = detector.detect(frame)
            for zone, people in runtime.tracker.update(detections):
                in_zone = [
                    d.confidence for d in detections
                    if d.confidence >= config.min_confidence
                    and point_in_polygon(d.point, zone.polygon)
                ]
                confidence = (
                    sum(in_zone) / len(in_zone) if in_zone else 1.0)
                sent = call(
                    lambda zone=zone, people=people,
                    confidence=confidence: client.send_occupancy(
                        people=people,
                        zone_id=zone.zone_id,
                        table_id=None if zone.zone_id else zone.table_id,
                        confidence=round(confidence, 3)),
                    "ocupação")
                if sent:
                    stats.occupancy_sent += 1

        stats.iterations += 1
        if iterations is None or stats.iterations < iterations:
            if config.frame_interval_seconds > 0:
                sleep(config.frame_interval_seconds)
    return stats


def _demo_config() -> EdgeConfig:
    """Config sintética p/ --simulate --dry-run sem arquivo."""
    zone = Zone(
        zone_id=None, table_id="demo-mesa-1",
        polygon=[Point(0.05, 0.1), Point(0.55, 0.1),
                 Point(0.55, 0.9), Point(0.05, 0.9)])
    camera = CameraConfig(
        camera_id="demo-camera", name="Câmera demo", zones=[zone],
        simulated_people=[(0.3, 0.5), (0.35, 0.6)],
        simulated_schedule=[(0, 0), (3, 2), (9, 0)])
    return EdgeConfig(cameras=[camera], frame_interval_seconds=0.2)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="camera-edge",
        description="Olho Certo camera-edge: conta pessoas por zona "
                    "e publica só eventos de ocupação para a API.")
    parser.add_argument("--config", help="arquivo JSON de configuração")
    parser.add_argument(
        "--simulate", action="store_true",
        help="fonte/detector simulados determinísticos (sem câmera)")
    parser.add_argument(
        "--dry-run", action="store_true",
        help="não chama a API; imprime o que enviaria")
    parser.add_argument(
        "--iterations", type=int, default=None,
        help="número de voltas do laço (padrão: infinito)")
    parser.add_argument("--api-url", help="sobrescreve OLHO_CERTO_API_URL")
    args = parser.parse_args(argv)

    config = load_config(args.config)
    if args.api_url:
        config.api_url = args.api_url
    if args.simulate and args.dry_run and not config.cameras:
        demo = _demo_config()
        demo.api_url = config.api_url
        config = demo
    try:
        config.validate(require_token=not args.dry_run)
        if args.simulate and not args.dry_run and not config.cameras:
            raise ValueError(
                "--simulate contra a API precisa de --config com "
                "câmeras/zonas reais (zone_id da API); sem config, "
                "use --dry-run para a demonstração local")
        client: Any = (
            NullClient() if args.dry_run
            else ApiClient(config.api_url, config.edge_token))
        stats = run_edge(
            config, client, simulate=args.simulate,
            iterations=args.iterations)
    except KeyboardInterrupt:
        print("encerrado")
        return 0
    except (ValueError, RuntimeError, ApiError) as exc:
        print(f"erro: {exc}", file=sys.stderr)
        return 1
    print(f"fim: {stats.iterations} voltas, {stats.heartbeats} "
          f"heartbeats, {stats.occupancy_sent} ocupações enviadas")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
