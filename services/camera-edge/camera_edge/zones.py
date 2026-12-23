"""Zonas da câmera e contagem de pessoas com suavização/histerese.

Cada zona é um polígono normalizado vinculado a uma mesa (zone_id +
table_id vêm do cadastro na API/web). A contagem crua por frame
oscila (detector perde/acha a pessoa por 1 frame); o ZoneCounter só
adota um novo valor depois que ele se repete por `confirm_frames`
frames seguidos — é essa histerese que evita publicar
"2, 1, 2, 1..." para a API. Só mudanças confirmadas viram evento.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .detectors import Detection
from .geometry import Point, point_in_polygon, validate_polygon


@dataclass
class Zone:
    zone_id: str | None
    table_id: str | None
    polygon: list[Point]
    camera_id: str | None = None

    def __post_init__(self) -> None:
        validate_polygon(self.polygon)
        if not self.zone_id and not self.table_id:
            raise ValueError("zona precisa de zone_id ou table_id")

    @classmethod
    def from_dict(cls, raw: dict, camera_id: str | None = None) -> "Zone":
        polygon = [
            Point(float(p["x"]), float(p["y"])) for p in raw["polygon"]
        ]
        return cls(
            zone_id=raw.get("zone_id") or raw.get("zoneId"),
            table_id=raw.get("table_id") or raw.get("tableId"),
            polygon=polygon,
            camera_id=camera_id,
        )


def count_people(
    detections: list[Detection],
    zones: list[Zone],
    *,
    min_confidence: float = 0.4,
) -> dict[str, int]:
    """Contagem crua por zona (chave: zone_id ou table_id).

    Uma pessoa pode cair em duas zonas sobrepostas e contar nas duas
    (desenhe zonas sem sobreposição no web); detecção abaixo da
    confiança mínima é ignorada.
    """
    counts: dict[str, int] = {}
    for zone in zones:
        key = zone.zone_id or zone.table_id or ""
        counts[key] = sum(
            1 for d in detections
            if d.confidence >= min_confidence
            and point_in_polygon(d.point, zone.polygon))
    return counts


@dataclass
class ZoneCounter:
    """Suavização por confirmação: novo valor só vale após repetir.

    - `current`: valor confirmado (o que foi/será publicado).
    - Um candidato diferente precisa aparecer em `confirm_frames`
      frames CONSECUTIVOS para virar o novo `current`.
    - Oscilação 2,1,2,1 nunca confirma o 1 (confirm_frames=3).
    - O primeiro valor também passa pela confirmação, exceto se
      `confirm_frames <= 1`.
    """

    confirm_frames: int = 3
    current: int | None = None
    _candidate: int | None = field(default=None, repr=False)
    _candidate_frames: int = field(default=0, repr=False)

    def update(self, raw_count: int) -> int | None:
        """Alimenta um frame; devolve o novo valor se ele mudou."""
        if raw_count == self.current:
            self._candidate = None
            self._candidate_frames = 0
            return None
        if raw_count == self._candidate:
            self._candidate_frames += 1
        else:
            self._candidate = raw_count
            self._candidate_frames = 1
        if self._candidate_frames >= max(1, self.confirm_frames):
            self.current = raw_count
            self._candidate = None
            self._candidate_frames = 0
            return self.current
        return None


class ZoneTracker:
    """Um ZoneCounter por zona; update() devolve só as mudanças."""

    def __init__(
        self,
        zones: list[Zone],
        *,
        confirm_frames: int = 3,
        min_confidence: float = 0.4,
    ) -> None:
        self.zones = zones
        self.min_confidence = min_confidence
        self._counters = {
            (z.zone_id or z.table_id or ""): ZoneCounter(confirm_frames)
            for z in zones
        }
        self._zone_by_key = {
            (z.zone_id or z.table_id or ""): z for z in zones
        }

    def update(
        self, detections: list[Detection],
    ) -> list[tuple[Zone, int]]:
        """Frame novo -> [(zona, pessoas)] só do que mudou confirmado."""
        raw = count_people(
            detections, self.zones, min_confidence=self.min_confidence)
        changes: list[tuple[Zone, int]] = []
        for key, count in raw.items():
            confirmed = self._counters[key].update(count)
            if confirmed is not None:
                changes.append((self._zone_by_key[key], confirmed))
        return changes

    def current_counts(self) -> dict[str, int | None]:
        return {k: c.current for k, c in self._counters.items()}
