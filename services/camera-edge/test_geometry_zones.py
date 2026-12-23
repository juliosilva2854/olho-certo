"""Polígono, contagem por zona e histerese (sem dependências)."""
import unittest

from camera_edge.detectors import Detection
from camera_edge.geometry import Point, point_in_polygon, validate_polygon
from camera_edge.zones import Zone, ZoneCounter, ZoneTracker, count_people

SQUARE = [Point(0.1, 0.1), Point(0.5, 0.1), Point(0.5, 0.6),
          Point(0.1, 0.6)]
# Polígono côncavo em L.
L_SHAPE = [Point(0, 0), Point(1, 0), Point(1, 0.5), Point(0.5, 0.5),
           Point(0.5, 1), Point(0, 1)]


class TestPointInPolygon(unittest.TestCase):
    def test_dentro_e_fora(self):
        self.assertTrue(point_in_polygon(Point(0.3, 0.3), SQUARE))
        self.assertFalse(point_in_polygon(Point(0.7, 0.3), SQUARE))
        self.assertFalse(point_in_polygon(Point(0.3, 0.9), SQUARE))

    def test_borda_e_vertice_contam_como_dentro(self):
        self.assertTrue(point_in_polygon(Point(0.1, 0.3), SQUARE))
        self.assertTrue(point_in_polygon(Point(0.5, 0.6), SQUARE))

    def test_concavo(self):
        self.assertTrue(point_in_polygon(Point(0.75, 0.25), L_SHAPE))
        self.assertTrue(point_in_polygon(Point(0.25, 0.75), L_SHAPE))
        # O "entalhe" do L está fora.
        self.assertFalse(point_in_polygon(Point(0.75, 0.75), L_SHAPE))

    def test_poligono_invalido(self):
        self.assertFalse(point_in_polygon(
            Point(0.5, 0.5), [Point(0, 0), Point(1, 1)]))
        with self.assertRaises(ValueError):
            validate_polygon([Point(0, 0), Point(1, 1)])
        with self.assertRaises(ValueError):
            validate_polygon(
                [Point(0, 0), Point(1.2, 0), Point(0, 1)])


class TestCountPeople(unittest.TestCase):
    def setUp(self):
        self.zone = Zone(zone_id="z1", table_id="t1", polygon=SQUARE)

    def test_conta_so_dentro_e_acima_da_confianca(self):
        detections = [
            Detection(Point(0.3, 0.3), 0.9),
            Detection(Point(0.4, 0.4), 0.8),
            Detection(Point(0.9, 0.9), 0.99),   # fora da zona
            Detection(Point(0.3, 0.4), 0.2),    # confiança baixa
        ]
        self.assertEqual(
            count_people(detections, [self.zone],
                         min_confidence=0.4),
            {"z1": 2})

    def test_zona_exige_id(self):
        with self.assertRaises(ValueError):
            Zone(zone_id=None, table_id=None, polygon=SQUARE)


class TestZoneCounterHysteresis(unittest.TestCase):
    def test_oscilacao_nao_confirma(self):
        counter = ZoneCounter(confirm_frames=3)
        # Confirma 2 após 3 frames iguais.
        self.assertIsNone(counter.update(2))
        self.assertIsNone(counter.update(2))
        self.assertEqual(counter.update(2), 2)
        # Oscila 1,2,1,2: nunca confirma o 1.
        for raw in (1, 2, 1, 2, 1, 2):
            self.assertIsNone(counter.update(raw))
        self.assertEqual(counter.current, 2)
        # Mudança sustentada confirma.
        self.assertIsNone(counter.update(0))
        self.assertIsNone(counter.update(0))
        self.assertEqual(counter.update(0), 0)

    def test_confirm_frames_1_e_imediato(self):
        counter = ZoneCounter(confirm_frames=1)
        self.assertEqual(counter.update(3), 3)
        self.assertIsNone(counter.update(3))
        self.assertEqual(counter.update(0), 0)


class TestZoneTracker(unittest.TestCase):
    def test_so_mudancas_confirmadas(self):
        zone = Zone(zone_id="z1", table_id="t1", polygon=SQUARE)
        tracker = ZoneTracker([zone], confirm_frames=2)
        two = [Detection(Point(0.3, 0.3)), Detection(Point(0.4, 0.4))]
        self.assertEqual(tracker.update(two), [])
        changes = tracker.update(two)
        self.assertEqual([(z.zone_id, n) for z, n in changes],
                         [("z1", 2)])
        self.assertEqual(tracker.update(two), [])
        self.assertEqual(tracker.current_counts(), {"z1": 2})


if __name__ == "__main__":
    unittest.main()
