"""Testes das regras puras legadas (alerts.py). Roda com unittest
e também com pytest. O motor autoritativo é o do servidor
(services/api/src/alerts.ts, testado em test/camera-alerts.test.ts).
"""
import unittest

from alerts import AlertType, TableState, evaluate_salon, evaluate_table


def types(state):
    return {a.type for a in evaluate_table(state)}


class TestEvaluateTable(unittest.TestCase):
    def test_mesa_vaga(self):
        self.assertIn(AlertType.MESA_VAGA, types(
            TableState("7", people=0, empty_since_min=3, open_tab=False)))

    def test_mesa_vaga_nao_dispara_com_comanda_aberta(self):
        self.assertNotIn(AlertType.MESA_VAGA, types(
            TableState("7", people=0, empty_since_min=3, open_tab=True)))

    def test_esperando_atendimento(self):
        self.assertIn(AlertType.ESPERANDO_ATENDIMENTO, types(
            TableState("7", people=2, people_since_min=8,
                       items_ordered=0)))

    def test_esperando_pedido(self):
        self.assertIn(AlertType.ESPERANDO_PEDIDO, types(
            TableState("7", people=2, items_ordered=3,
                       order_waiting_min=20)))

    def test_mesa_tranquila_sem_alerta(self):
        self.assertEqual(types(TableState(
            "7", people=2, people_since_min=3, items_ordered=2,
            minutes_since_last_item=4, order_waiting_min=6)), set())

    def test_salao_cheio_percentual(self):
        self.assertEqual(len(evaluate_salon(9, 10)), 1)
        self.assertEqual(evaluate_salon(8, 10), [])
        self.assertEqual(evaluate_salon(0, 0), [])


if __name__ == "__main__":
    unittest.main()
