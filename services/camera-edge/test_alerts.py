from alerts import AlertType, TableState, evaluate_table


def types(state):
    return {a.type for a in evaluate_table(state)}


def test_mesa_vaga():
    assert AlertType.MESA_VAGA in types(
        TableState("7", people=0, empty_since_min=3, open_tab=False))


def test_mesa_vaga_nao_dispara_com_comanda_aberta():
    assert AlertType.MESA_VAGA not in types(
        TableState("7", people=0, empty_since_min=3, open_tab=True))


def test_esperando_atendimento():
    assert AlertType.ESPERANDO_ATENDIMENTO in types(
        TableState("7", people=2, people_since_min=8, items_ordered=0))


def test_esperando_pedido():
    assert AlertType.ESPERANDO_PEDIDO in types(
        TableState("7", people=2, items_ordered=3, order_waiting_min=20))


def test_mesa_tranquila_sem_alerta():
    assert types(TableState("7", people=2, people_since_min=3,
                            items_ordered=2, minutes_since_last_item=4,
                            order_waiting_min=6)) == set()
