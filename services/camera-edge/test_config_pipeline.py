"""Config (JSON + env), pipeline simulado determinístico e parser
da saída YOLO (função pura, sem onnxruntime/modelo)."""
import json
import tempfile
import unittest
from pathlib import Path

from camera_edge.config import config_from_dict, load_config
from camera_edge.detectors import SimulatedDetector, parse_yolo_output
from camera_edge.edge import NullClient, run_edge
from camera_edge.sources import SimulatedFrameSource

EXAMPLE = {
    "api_url": "http://localhost:3333",
    "heartbeat_seconds": 30,
    "cameras": [{
        "camera_id": "cam-1",
        "name": "Câmera salão",
        "source": "rtsp://usuario:senha@192.168.0.10:554/stream1",
        "zones": [{
            "zone_id": "zona-1",
            "table_id": "mesa-1",
            "polygon": [{"x": 0.05, "y": 0.1}, {"x": 0.55, "y": 0.1},
                        {"x": 0.55, "y": 0.9}, {"x": 0.05, "y": 0.9}],
        }],
        "simulated": {
            "people_points": [[0.3, 0.5], [0.35, 0.6]],
            "schedule": [[0, 0], [3, 2], [9, 0]],
        },
    }],
}


class TestConfig(unittest.TestCase):
    def test_json_e_env_tem_precedencia(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "config.json"
            path.write_text(json.dumps(EXAMPLE), encoding="utf-8")
            config = load_config(path, env={
                "OLHO_CERTO_API_URL": "https://api.exemplo.com",
                "OLHO_CERTO_EDGE_TOKEN": "oc_edge_abc",
                "OLHO_CERTO_EDGE_HEARTBEAT_SECONDS": "15",
            })
        self.assertEqual(config.api_url, "https://api.exemplo.com")
        self.assertEqual(config.edge_token, "oc_edge_abc")
        self.assertEqual(config.heartbeat_seconds, 15.0)
        self.assertEqual(len(config.cameras), 1)
        zone = config.cameras[0].zones[0]
        self.assertEqual(zone.zone_id, "zona-1")
        self.assertEqual(zone.table_id, "mesa-1")
        self.assertEqual(len(zone.polygon), 4)
        config.validate()

    def test_sem_token_falha_na_validacao(self):
        config = config_from_dict(EXAMPLE)
        with self.assertRaises(ValueError):
            config.validate()
        config.validate(require_token=False)  # dry-run pode

    def test_modelo_env_liga_detector_yolo(self):
        config = load_config(None, env={
            "OLHO_CERTO_EDGE_TOKEN": "oc_edge_abc",
            "OLHO_CERTO_EDGE_MODEL": "/opt/modelo.onnx",
        })
        self.assertEqual(config.detector_kind, "yolo-onnx")
        self.assertEqual(config.model_path, "/opt/modelo.onnx")


class TestSimulatedPipeline(unittest.TestCase):
    def test_fonte_deterministica(self):
        source = SimulatedFrameSource(
            "cam-1", people_points=[(0.3, 0.5)],
            schedule=[(0, 0), (2, 1)])
        counts = [
            len(source.next_frame(0).metadata["people_points"])
            for _ in range(4)
        ]
        self.assertEqual(counts, [0, 0, 1, 1])
        detector = SimulatedDetector()
        frame = SimulatedFrameSource(
            "cam-1", people_points=[(0.3, 0.5)]).next_frame(0)
        detections = detector.detect(frame)
        self.assertEqual(len(detections), 1)
        self.assertAlmostEqual(detections[0].point.x, 0.3, places=2)

    def test_laco_simulado_publica_so_mudancas(self):
        config = config_from_dict(EXAMPLE)
        config.frame_interval_seconds = 0
        config.heartbeat_seconds = 1000  # um heartbeat só
        client = NullClient(log=lambda _msg: None)
        ticks = iter(range(1000))
        stats = run_edge(
            config, client, simulate=True, iterations=14,
            sleep=lambda _s: None, clock=lambda: float(next(ticks)),
            log=lambda _msg: None)
        occupancy = [payload for kind, payload in client.sent
                     if kind == "occupancy"]
        # Roteiro: vazio -> 2 pessoas (tick 3) -> vazio (tick 9),
        # com confirmação de 3 frames: publica 0, 2, 0 uma vez cada.
        self.assertEqual([o["people"] for o in occupancy], [0, 2, 0])
        self.assertTrue(all(o["zoneId"] == "zona-1" for o in occupancy))
        self.assertEqual(stats.heartbeats, 1)
        self.assertEqual(stats.occupancy_sent, 3)
        statuses = [payload for kind, payload in client.sent
                    if kind == "camera-status"]
        self.assertEqual(statuses,
                         [{"cameraId": "cam-1", "status": "online"}])


class TestParseYoloOutput(unittest.TestCase):
    def test_pessoa_acima_do_limiar_vira_ponto_dos_pes(self):
        # [1, 5, 2]: cx, cy, w, h, score(classe 0=pessoa), 2 caixas.
        output = [[
            [320.0, 64.0],    # cx
            [320.0, 64.0],    # cy
            [80.0, 40.0],     # w
            [160.0, 80.0],    # h
            [0.9, 0.2],       # confiança pessoa (2ª abaixo do limiar)
        ]]
        detections = parse_yolo_output(output, confidence_threshold=0.4)
        self.assertEqual(len(detections), 1)
        self.assertAlmostEqual(detections[0].point.x, 0.5)
        # Pés: (cy + h/2) / 640 = (320 + 80) / 640.
        self.assertAlmostEqual(detections[0].point.y, 0.625)
        self.assertAlmostEqual(detections[0].confidence, 0.9)

    def test_saida_vazia(self):
        self.assertEqual(parse_yolo_output([]), [])
        self.assertEqual(parse_yolo_output([[]]), [])


if __name__ == "__main__":
    unittest.main()
