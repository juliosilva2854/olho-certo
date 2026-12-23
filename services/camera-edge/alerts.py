"""Motor de regras de alerta do salão (referência pura, legado).

Cruza o estado vindo da câmera (pessoas por zona/mesa) com o estado do PDV
(comanda, itens, KDS) e gera alertas. Sem vídeo, sem reconhecimento facial:
só contagem de pessoas por zona.

Este módulo é puro (sem I/O) e foi o rascunho das regras. A versão
AUTORITATIVA hoje é o motor no servidor (services/api/src/alerts.ts),
que cruza a ocupação publicada pelo edge com comandas/itens reais,
tem dedupe/ack/silêncio e resolve sozinho — inclusive com uma
definição de mesa_vaga diferente (mesa consta ocupada mas sem
ninguém). Este arquivo fica como referência testável das regras e
para experimentos locais; o edge em produção só publica ocupação.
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
    SALAO_CHEIO = "salao_cheio"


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
    severity: str = "info"          # info | warning | critical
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
                            severity="warning"))

    if state.order_waiting_min is not None \
            and state.order_waiting_min >= cfg.waiting_order_min:
        alerts.append(Alert(AlertType.ESPERANDO_PEDIDO, t,
                            f"Mesa {t} esperando pedido há "
                            f"{state.order_waiting_min:.0f} min",
                            severity="warning"))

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
                            severity="warning"))

    return alerts


def evaluate_salon(
    tables_with_people: int,
    total_tables: int,
    threshold_percent: float = 90,
) -> list[Alert]:
    """salao_cheio: percentual de mesas com gente atinge o limiar.

    No servidor, o limiar viaja no campo thresholdMinutes da regra
    (percentual 1–100, não tempo — ver services/api/src/alerts.ts).
    """
    if total_tables <= 0:
        return []
    pct = tables_with_people / total_tables * 100
    if pct < threshold_percent:
        return []
    return [Alert(
        AlertType.SALAO_CHEIO, "",
        f"Salão cheio: {tables_with_people} de {total_tables} mesas "
        f"com gente ({pct:.0f}%)")]
