"""Cliente HTTP da API do Olho Certo (só stdlib: urllib).

Autenticação: header x-edge-token com o token do pareamento
(mostrado uma vez na criação do dispositivo; aqui ele vem de
OLHO_CERTO_EDGE_TOKEN/config local e nunca é logado).

Retry com backoff exponencial + jitter em erro de rede/5xx/429;
4xx (token inválido, zona de outro tenant...) não repete — é erro
de configuração, repetir não resolve. sleep/random são injetáveis
p/ teste determinístico.
"""
from __future__ import annotations

import json
import random
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

# Teto de leitura da resposta: a API devolve JSON pequeno; sem teto,
# um servidor comprometido/adulterado podia encher a memória do mini-PC.
MAX_RESPONSE_BYTES = 1_000_000


class _SemRedirect(urllib.request.HTTPRedirectHandler):
    """Nao segue redirect: o header x-edge-token nao pode vazar para
    outro host se a API (ou um MITM em HTTP local) responder 3xx."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _opener_padrao():
    return urllib.request.build_opener(_SemRedirect).open

VERSION = "0.1.0"


class ApiError(Exception):
    """Erro HTTP da API (status + corpo), sem retry quando 4xx."""

    def __init__(self, status: int, body: str) -> None:
        super().__init__(f"API respondeu {status}: {body[:200]}")
        self.status = status
        self.body = body


class ApiClient:
    def __init__(
        self,
        base_url: str,
        edge_token: str,
        *,
        timeout_seconds: float = 10.0,
        max_retries: int = 4,
        backoff_base_seconds: float = 0.5,
        backoff_max_seconds: float = 30.0,
        sleep: Callable[[float], None] = time.sleep,
        jitter: Callable[[], float] = random.random,
        opener: Callable[..., Any] | None = None,
    ) -> None:
        if not base_url:
            raise ValueError(
                "URL da API não configurada "
                "(OLHO_CERTO_API_URL ou config api_url)")
        esquema = urllib.parse.urlsplit(base_url).scheme.lower()
        if esquema not in ("http", "https"):
            # Sem isso, file://, ftp:// etc. entrariam no urlopen.
            raise ValueError(
                f"api_url deve ser http(s), não {esquema or 'sem esquema'}: "
                "o token do edge só vai para a API por HTTP/HTTPS")
        if not edge_token:
            raise ValueError(
                "token do edge não configurado "
                "(OLHO_CERTO_EDGE_TOKEN ou config edge_token); "
                "pareie o dispositivo no web/API para gerar um")
        self.base_url = base_url.rstrip("/")
        self._edge_token = edge_token
        self.timeout_seconds = timeout_seconds
        self.max_retries = max_retries
        self.backoff_base_seconds = backoff_base_seconds
        self.backoff_max_seconds = backoff_max_seconds
        self._sleep = sleep
        self._jitter = jitter
        self._opener = opener or _opener_padrao()

    def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        body = json.dumps(payload).encode("utf-8")
        last_error: Exception | None = None
        for attempt in range(self.max_retries + 1):
            request = urllib.request.Request(
                f"{self.base_url}{path}",
                data=body,
                method="POST",
                headers={
                    "content-type": "application/json",
                    "x-edge-token": self._edge_token,
                    "user-agent": f"olho-certo-camera-edge/{VERSION}",
                },
            )
            try:
                with self._opener(
                        request, timeout=self.timeout_seconds) as response:
                    raw = response.read(
                        MAX_RESPONSE_BYTES + 1).decode("utf-8")
                    if len(raw) > MAX_RESPONSE_BYTES:
                        raise ApiError(0, "resposta da API grande demais")
                    return json.loads(raw) if raw else {}
            except urllib.error.HTTPError as exc:
                detail = exc.read(
                    MAX_RESPONSE_BYTES).decode("utf-8", "replace")
                if exc.code < 500 and exc.code != 429:
                    raise ApiError(exc.code, detail) from exc
                last_error = ApiError(exc.code, detail)
            except (urllib.error.URLError, TimeoutError,
                    ConnectionError) as exc:
                last_error = exc
            if attempt < self.max_retries:
                delay = min(
                    self.backoff_max_seconds,
                    self.backoff_base_seconds * (2 ** attempt))
                self._sleep(delay + self._jitter() * delay * 0.25)
        assert last_error is not None
        raise last_error

    def heartbeat(
        self,
        cameras: list[dict[str, str]] | None = None,
        *,
        version: str = VERSION,
    ) -> dict[str, Any]:
        """POST /edge/heartbeat {version, cameras:[{cameraId,status}]}."""
        payload: dict[str, Any] = {"version": version}
        if cameras:
            payload["cameras"] = cameras
        return self._post("/edge/heartbeat", payload)

    def send_occupancy(
        self,
        *,
        people: int,
        zone_id: str | None = None,
        table_id: str | None = None,
        confidence: float | None = None,
    ) -> dict[str, Any]:
        """POST /edge/occupancy (zoneId resolve a mesa na API)."""
        if not zone_id and not table_id:
            raise ValueError("ocupação exige zone_id ou table_id")
        payload: dict[str, Any] = {"people": people}
        if zone_id:
            payload["zoneId"] = zone_id
        if table_id:
            payload["tableId"] = table_id
        if confidence is not None:
            payload["confidence"] = confidence
        return self._post("/edge/occupancy", payload)

    def camera_status(
        self, camera_id: str, status: str,
    ) -> dict[str, Any]:
        """POST /edge/camera-status {cameraId, status}."""
        if status not in ("online", "offline"):
            raise ValueError(f"status de câmera inválido: {status}")
        return self._post(
            "/edge/camera-status",
            {"cameraId": camera_id, "status": status})
