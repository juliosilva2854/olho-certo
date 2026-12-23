"""Olho Certo camera-edge: contagem de pessoas por zona no mini-PC.

Só eventos de ocupação/heartbeat sobem para a API — nunca vídeo,
sem reconhecimento facial. Ver README.md da pasta.
"""
from .client import VERSION

__all__ = ["VERSION"]
__version__ = VERSION
