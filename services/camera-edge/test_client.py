"""Cliente da API contra um servidor falso local (http.server).

Valida headers/payload do contrato /edge/*, retry com backoff em
5xx e ausência de retry em 401 (token inválido é erro de config).
"""
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from camera_edge.client import ApiClient, ApiError


class FakeApi:
    """Servidor falso: registra requisições e responde por roteiro."""

    def __init__(self):
        self.requests = []
        self.script = []  # status por requisição; default 200
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("content-length", 0))
                body = self.rfile.read(length).decode("utf-8")
                outer.requests.append({
                    "path": self.path,
                    "token": self.headers.get("x-edge-token"),
                    "content_type": self.headers.get("content-type"),
                    "body": json.loads(body) if body else {},
                })
                status = outer.script.pop(0) if outer.script else 200
                payload = json.dumps({"ok": status < 300}).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(
            target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class TestApiClient(unittest.TestCase):
    def setUp(self):
        self.api = FakeApi()
        self.sleeps = []
        self.client = ApiClient(
            self.api.url, "oc_edge_token-de-teste",
            sleep=self.sleeps.append, jitter=lambda: 0.0)

    def tearDown(self):
        self.api.close()

    def test_heartbeat_e_ocupacao_no_contrato(self):
        self.client.heartbeat(
            [{"cameraId": "cam-1", "status": "online"}])
        self.client.send_occupancy(
            people=3, zone_id="zona-1", confidence=0.9)
        self.client.camera_status("cam-1", "offline")

        heartbeat, occupancy, status = self.api.requests
        self.assertEqual(heartbeat["path"], "/edge/heartbeat")
        self.assertEqual(heartbeat["token"], "oc_edge_token-de-teste")
        self.assertEqual(heartbeat["body"]["version"], "0.1.0")
        self.assertEqual(heartbeat["body"]["cameras"],
                         [{"cameraId": "cam-1", "status": "online"}])
        self.assertEqual(occupancy["path"], "/edge/occupancy")
        self.assertEqual(occupancy["body"],
                         {"people": 3, "zoneId": "zona-1",
                          "confidence": 0.9})
        self.assertEqual(status["path"], "/edge/camera-status")
        self.assertEqual(status["body"],
                         {"cameraId": "cam-1", "status": "offline"})

    def test_retry_com_backoff_em_5xx(self):
        self.api.script = [500, 503, 200]
        result = self.client.heartbeat()
        self.assertEqual(result, {"ok": True})
        self.assertEqual(len(self.api.requests), 3)
        # Backoff exponencial a partir de 0.5s (jitter zerado).
        self.assertEqual(self.sleeps, [0.5, 1.0])

    def test_sem_retry_em_401(self):
        self.api.script = [401]
        with self.assertRaises(ApiError) as ctx:
            self.client.heartbeat()
        self.assertEqual(ctx.exception.status, 401)
        self.assertEqual(len(self.api.requests), 1)
        self.assertEqual(self.sleeps, [])

    def test_esgota_retries_e_levanta(self):
        self.api.script = [500, 500, 500, 500, 500]
        with self.assertRaises(ApiError):
            self.client.heartbeat()
        self.assertEqual(len(self.api.requests), 5)  # 1 + 4 retries

    def test_validacao_local(self):
        with self.assertRaises(ValueError):
            ApiClient("", "token")
        with self.assertRaises(ValueError):
            ApiClient("http://localhost:3333", "")
        with self.assertRaises(ValueError):
            self.client.send_occupancy(people=1)
        with self.assertRaises(ValueError):
            self.client.camera_status("cam-1", "desconhecido")


if __name__ == "__main__":
    unittest.main()
