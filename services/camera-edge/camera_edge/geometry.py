"""Geometria das zonas: ponto-no-polígono em coordenadas normalizadas.

Todas as coordenadas são normalizadas 0–1 sobre o frame (x da
esquerda p/ direita, y de cima p/ baixo), o mesmo formato que a API
guarda em camera_zones.polygon e que o web desenha sobre a imagem.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Point:
    x: float
    y: float


def _on_segment(p: Point, a: Point, b: Point, eps: float = 1e-9) -> bool:
    """True se p está sobre o segmento a-b (borda conta como dentro)."""
    cross = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)
    if abs(cross) > eps:
        return False
    return (min(a.x, b.x) - eps <= p.x <= max(a.x, b.x) + eps
            and min(a.y, b.y) - eps <= p.y <= max(a.y, b.y) + eps)


def point_in_polygon(point: Point, polygon: list[Point]) -> bool:
    """Ray casting; ponto sobre a borda/vértice conta como dentro.

    Polígono com menos de 3 pontos não contém nada (a API também
    exige >= 3 ao cadastrar a zona).
    """
    if len(polygon) < 3:
        return False
    inside = False
    n = len(polygon)
    for i in range(n):
        a = polygon[i]
        b = polygon[(i + 1) % n]
        if _on_segment(point, a, b):
            return True
        # Aresta cruza a horizontal do ponto? (regra do ray casting,
        # com o vértice contado uma vez só via desigualdade estrita
        # de um dos lados.)
        if (a.y > point.y) != (b.y > point.y):
            x_cross = a.x + (point.y - a.y) * (b.x - a.x) / (b.y - a.y)
            if point.x < x_cross:
                inside = not inside
    return inside


def validate_polygon(polygon: list[Point]) -> list[Point]:
    """Valida o polígono vindo da config/API; levanta ValueError."""
    if len(polygon) < 3:
        raise ValueError("polígono da zona precisa de ao menos 3 pontos")
    for p in polygon:
        if not (0.0 <= p.x <= 1.0 and 0.0 <= p.y <= 1.0):
            raise ValueError(
                f"ponto do polígono fora de 0–1: ({p.x}, {p.y})")
    return polygon
