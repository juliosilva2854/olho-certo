"""Fontes de frames plugáveis.

- SimulatedFrameSource: cena sintética determinística (pessoas
  entram/saem das zonas num roteiro fixo por tick) p/ demo/testes
  sem câmera — é a fonte do modo --simulate.
- OpenCvFrameSource: arquivo de vídeo ou stream RTSP via OpenCV,
  com import OPCIONAL: sem opencv instalado, construir a fonte
  levanta erro claro; o restante do pacote funciona sem a lib.

A URL RTSP (com credencial, se houver) vive SÓ na config local do
mini-PC — nunca é enviada à API (a API guarda host/caminho +
secretRef; ver migration 0008).
"""
from __future__ import annotations

import math
from typing import Iterator, Protocol

from .detectors import Frame


class FrameSource(Protocol):
    camera_id: str

    def frames(self) -> Iterator[Frame]:
        ...


class SimulatedFrameSource:
    """Cena determinística: N pessoas orbitando pontos-base.

    Cada pessoa tem um ponto-base (x, y) e oscila levemente ao redor
    dele (seno do tick), entrando/saindo conforme o roteiro:
    `schedule` é uma lista de (tick_inicial, pessoas_ativas) — ex.:
    [(0, 0), (5, 2), (20, 0)] = vazio, 2 pessoas do tick 5 ao 19,
    vazio depois. Sem schedule, todas as pessoas ficam sempre.
    Determinístico: mesmo tick = mesmo frame, sempre.
    """

    def __init__(
        self,
        camera_id: str,
        people_points: list[tuple[float, float]] | None = None,
        schedule: list[tuple[int, int]] | None = None,
        *,
        confidence: float = 0.95,
    ) -> None:
        self.camera_id = camera_id
        self.people_points = people_points or [(0.3, 0.5), (0.7, 0.5)]
        self.schedule = sorted(schedule or [(0, len(self.people_points))])
        self.confidence = confidence
        self._tick = 0

    def _active_people(self, tick: int) -> int:
        active = self.schedule[0][1]
        for start, count in self.schedule:
            if tick >= start:
                active = count
        return max(0, min(active, len(self.people_points)))

    def next_frame(self, timestamp: float) -> Frame:
        tick = self._tick
        self._tick += 1
        points = []
        for i in range(self._active_people(tick)):
            base_x, base_y = self.people_points[i]
            # Oscilação pequena e determinística (não sai da zona se
            # o ponto-base estiver longe da borda).
            x = base_x + 0.01 * math.sin(tick / 3 + i)
            y = base_y + 0.01 * math.cos(tick / 4 + i)
            points.append((x, y, self.confidence))
        return Frame(
            camera_id=self.camera_id, timestamp=timestamp,
            metadata={"people_points": points, "tick": tick})

    def frames(self, clock=lambda: 0.0) -> Iterator[Frame]:
        while True:
            yield self.next_frame(clock())


class OpenCvFrameSource:
    """Arquivo de vídeo ou RTSP via OpenCV (import opcional).

    `source` é o caminho do arquivo ou a URL rtsp:// completa (com
    credencial, só local). `reconnect_seconds` é só documentado aqui:
    quem reconecta é o laço do edge (edge.run_edge), que recria a
    fonte quando o stream cai e avisa camera-status offline/online.
    """

    def __init__(self, camera_id: str, source: str) -> None:
        if not source:
            raise ValueError(
                "fonte de vídeo exige caminho do arquivo ou URL RTSP "
                "na config local da câmera")
        if "://" in source and not source.lower().startswith(
                ("rtsp://", "rtsps://")):
            # OpenCV/FFmpeg abriria http/file/etc. da config: só RTSP
            # (ou caminho de arquivo local, sem esquema) é aceito.
            raise ValueError(
                "fonte de vídeo com esquema não suportado: use "
                "rtsp://... ou caminho de arquivo local")
        try:
            import cv2
        except ImportError as exc:
            raise RuntimeError(
                "fonte de vídeo/RTSP exige opencv-python-headless "
                "instalado no mini-PC (pip install "
                "opencv-python-headless); sem ele use --simulate") from exc
        self._cv2 = cv2
        self.camera_id = camera_id
        self.source = source
        self._capture = None

    def open(self) -> None:
        capture = self._cv2.VideoCapture(self.source)
        # Timeout de abertura/leitura (quando o backend suporta): sem
        # isso uma câmera travada congela o laço e o heartbeat junto.
        for prop, ms in (("CAP_PROP_OPEN_TIMEOUT_MSEC", 5000),
                         ("CAP_PROP_READ_TIMEOUT_MSEC", 5000)):
            try:
                capture.set(getattr(self._cv2, prop), ms)
            except Exception:
                pass
        if not capture.isOpened():
            capture.release()
            raise ConnectionError(
                f"não foi possível abrir a fonte da câmera "
                f"{self.camera_id} (arquivo/RTSP inacessível)")
        self._capture = capture

    def read(self, timestamp: float) -> Frame | None:
        """Próximo frame, ou None se o stream caiu/terminou."""
        if self._capture is None:
            self.open()
        ok, image = self._capture.read()
        if not ok or image is None:
            return None
        return Frame(
            camera_id=self.camera_id, timestamp=timestamp, image=image)

    def close(self) -> None:
        if self._capture is not None:
            self._capture.release()
            self._capture = None

    def frames(self, clock=lambda: 0.0) -> Iterator[Frame]:
        try:
            while True:
                frame = self.read(clock())
                if frame is None:
                    return
                yield frame
        finally:
            self.close()
