"""Detectores de pessoas plugáveis.

Um detector recebe um Frame e devolve Detection(s) com o PONTO DOS
PÉS da pessoa (x = centro horizontal da caixa, y = base da caixa),
normalizado 0–1 — é esse ponto que cai dentro/fora do polígono da
zona da mesa. Sem reconhecimento facial, sem identidade: só posição
e confiança.

Implementações:
- SimulatedDetector: determinístico, lê os pontos sintéticos que a
  fonte simulada embute no frame (testes/demo sem câmera).
- YoloOnnxDetector: adaptador OPCIONAL p/ modelo YOLO exportado em
  ONNX, rodando com onnxruntime+numpy SE instalados no mini-PC. Não
  baixa modelo nenhum: o caminho do .onnx vem da config/env e o
  arquivo é responsabilidade de quem instala. Sem as libs/modelo,
  levanta erro claro na construção (o restante do edge não quebra).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

from .geometry import Point


@dataclass
class Frame:
    """Um frame de uma câmera (ou sintético, no modo simulado)."""
    camera_id: str
    timestamp: float
    # Imagem crua (numpy array BGR) quando a fonte é vídeo/RTSP;
    # None no modo simulado.
    image: Any = None
    # Metadados da fonte simulada: {"people_points": [(x, y, conf)]}.
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Detection:
    """Pessoa detectada: ponto dos pés normalizado + confiança 0–1."""
    point: Point
    confidence: float = 1.0
    label: str = "person"


class Detector(Protocol):
    def detect(self, frame: Frame) -> list[Detection]:
        ...


class SimulatedDetector:
    """Detector determinístico p/ a fonte simulada.

    Lê frame.metadata["people_points"] = [(x, y), ...] ou
    [(x, y, confidence), ...] e devolve as detecções como estão
    (a fonte simulada já é a "verdade" da cena).
    """

    def detect(self, frame: Frame) -> list[Detection]:
        detections: list[Detection] = []
        for raw in frame.metadata.get("people_points", []):
            x, y = float(raw[0]), float(raw[1])
            confidence = float(raw[2]) if len(raw) > 2 else 1.0
            detections.append(Detection(Point(x, y), confidence))
        return detections


def parse_yolo_output(
    output: Any,
    *,
    confidence_threshold: float = 0.4,
    person_class: int = 0,
) -> list[Detection]:
    """Converte a saída crua de um YOLOv8 ONNX em Detection(s).

    Formato esperado: [1, 4 + num_classes, num_boxes] (cx, cy, w, h
    em pixels da entrada 640x640 + scores por classe), como lista
    aninhada ou numpy array. Função pura p/ ser testável sem
    onnxruntime/numpy/modelo. Coordenadas voltam normalizadas pelo
    tamanho da entrada assumido (640); quem chama com outro tamanho
    passa input_size via YoloOnnxDetector.
    """
    return _parse_yolo(output, 640, confidence_threshold, person_class)


def _parse_yolo(output, input_size, confidence_threshold, person_class):
    # Aceita numpy array (tem tolist) ou lista aninhada pura.
    data = output.tolist() if hasattr(output, "tolist") else output
    if not data:
        return []
    batch = data[0]
    if not batch or len(batch) < 5:
        return []
    num_boxes = len(batch[0])
    detections: list[Detection] = []
    for i in range(num_boxes):
        cx, cy, _w, h = (float(batch[0][i]), float(batch[1][i]),
                         float(batch[2][i]), float(batch[3][i]))
        class_row = 4 + person_class
        if class_row >= len(batch):
            break
        confidence = float(batch[class_row][i])
        if confidence < confidence_threshold:
            continue
        # Ponto dos pés: centro x, base da caixa em y.
        x = min(max(cx / input_size, 0.0), 1.0)
        y = min(max((cy + h / 2) / input_size, 0.0), 1.0)
        detections.append(Detection(Point(x, y), confidence))
    return detections


class YoloOnnxDetector:
    """Adaptador YOLO/ONNX opcional (onnxruntime + numpy).

    Uso no mini-PC:
        pip install onnxruntime numpy opencv-python-headless
        # modelo exportado por você (ex.: yolov8n.onnx), sem download
        OLHO_CERTO_EDGE_MODEL=/opt/olho-certo/yolov8n.onnx

    Pré-processamento: resize p/ input_size x input_size (sem
    letterbox nesta fase — distorce levemente; p/ zonas de mesa a
    contagem tolera), BGR->RGB, /255, NCHW. NMS não é aplicado:
    caixas duplicadas da mesma pessoa podem contar 2x; a suavização
    por zona (zones.ZoneCounter) reduz o efeito, mas validar com o
    modelo/câmera reais antes de confiar no número — este adaptador
    NÃO foi validado com modelo real nesta fase.
    """

    def __init__(
        self,
        model_path: str,
        *,
        input_size: int = 640,
        confidence_threshold: float = 0.4,
    ) -> None:
        if not model_path:
            raise ValueError(
                "YoloOnnxDetector exige o caminho do modelo .onnx "
                "(config detector.model_path ou OLHO_CERTO_EDGE_MODEL); "
                "nenhum modelo é baixado automaticamente")
        try:
            import numpy  # noqa: F401
            import onnxruntime
        except ImportError as exc:
            raise RuntimeError(
                "detector YOLO/ONNX exige onnxruntime e numpy "
                "instalados no mini-PC (pip install onnxruntime "
                "numpy); sem eles use o modo --simulate") from exc
        self._session = onnxruntime.InferenceSession(
            model_path, providers=["CPUExecutionProvider"])
        self._input_name = self._session.get_inputs()[0].name
        self.input_size = input_size
        self.confidence_threshold = confidence_threshold

    def detect(self, frame: Frame) -> list[Detection]:
        if frame.image is None:
            return []
        import numpy as np

        image = frame.image
        # Resize simples (nearest via slicing se cv2 não estiver aqui;
        # com cv2 usa INTER_LINEAR). Sem letterbox nesta fase.
        try:
            import cv2
            resized = cv2.resize(
                image, (self.input_size, self.input_size))
            rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)
        except ImportError:
            h, w = image.shape[:2]
            ys = (np.linspace(0, h - 1, self.input_size)).astype(int)
            xs = (np.linspace(0, w - 1, self.input_size)).astype(int)
            rgb = image[np.ix_(ys, xs)][:, :, ::-1]
        blob = (rgb.astype(np.float32) / 255.0).transpose(2, 0, 1)
        blob = np.expand_dims(blob, axis=0)
        output = self._session.run(None, {self._input_name: blob})[0]
        return _parse_yolo(
            output, self.input_size, self.confidence_threshold, 0)
