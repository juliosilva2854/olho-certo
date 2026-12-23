"""Motor de regras de alerta do salão.

Cruza o estado vindo da câmera (pessoas por zona/mesa) com o estado do PDV
(comanda, itens, KDS) e gera alertas. Sem vídeo, sem reconhecimento facial:
só contagem de pessoas por zona.

Este módulo é puro (sem I/O) para ser testável e reutilizável tanto no edge
local quanto na API.
"""
from dataclasses import dataclass, field
from enum import Enum


class AlertType(str, Enum):
    MESA_VAGA = "mesa_vaga"
    ESPERANDO_ATENDIMENTO = "esperando_atendimento"
    ESPERANDO_PEDIDO = "esperando_pedido"
    MESA_OCIOSA = "mesa_ociosa"
    CONTA_PEDIDA_SEM_PAGAMENTO = "conta_pedida_sem_pagamento"
    CAMERA_OFFLINE = "camera_offline"


@dataclass
class TableState:
    table_id: str
    people: int = 0                 # pessoas detectadas na zona da mesa
    people_since_min: float = 0     # há quantos minutos há gente (0 = vaga)
    empty_since_min: float = 0      # há quantos minutos está vaga
    open_tab: bool = False          # comanda aberta no PDV
    items_ordered: int = 0
    minutes_since_last_item: float | None = None
    order_waiting_min: float | None = None  # tempo do item mais antigo no KDS
    bill_requested_min: float | None = None


@dataclass
class AlertConfig:
    """Tempos configuráveis por loja (minutos)."""
    waiting_service_min: float = 5
    waiting_order_min: float = 15
    idle_table_min: float = 25
    bill_unpaid_min: float = 5
    empty_confirm_min: float = 2    # confirma vaga só após X min vazia


@dataclass
class Alert:
    type: AlertType
    table_id: str
    message: str
    severity: str = "info"          # info | warn | critical
    data: dict = field(default_factory=dict)


def evaluate_table(state: TableState, cfg: AlertConfig = AlertConfig()) -> list[Alert]:
    alerts: list[Alert] = []
    t = state.table_id

    if state.people == 0 and not state.open_tab and state.empty_since_min >= cfg.empty_confirm_min:
        alerts.append(Alert(AlertType.MESA_VAGA, t,
                            f"Mesa {t} vaga há {state.empty_since_min:.0f} min"))

    if state.people > 0 and state.items_ordered == 0 \
            and state.people_since_min >= cfg.waiting_service_min:
        alerts.append(Alert(AlertType.ESPERANDO_ATENDIMENTO, t,
                            f"Mesa {t} com {state.people} pessoa(s) há "
                            f"{state.people_since_min:.0f} min sem pedido",
                            severity="warn"))

    if state.order_waiting_min is not None \
            and state.order_waiting_min >= cfg.waiting_order_min:
        alerts.append(Alert(AlertType.ESPERANDO_PEDIDO, t,
                            f"Mesa {t} esperando pedido há "
                            f"{state.order_waiting_min:.0f} min",
                            severity="warn"))

    if state.people > 0 and state.minutes_since_last_item is not None \
            and state.minutes_since_last_item >= cfg.idle_table_min \
            and state.bill_requested_min is None:
        alerts.append(Alert(AlertType.MESA_OCIOSA, t,
                            f"Mesa {t} sem consumo novo há "
                            f"{state.minutes_since_last_item:.0f} min"))

    if state.bill_requested_min is not None \
            and state.bill_requested_min >= cfg.bill_unpaid_min:
        alerts.append(Alert(AlertType.CONTA_PEDIDA_SEM_PAGAMENTO, t,
                            f"Mesa {t} pediu a conta há "
                            f"{state.bill_requested_min:.0f} min",
                            severity="warn"))

    return alerts
