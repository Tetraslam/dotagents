"""Self-tests for errata.py."""

import unittest

from errata import BoundaryError, Q, convert, reset, round_trip, summary, swaps


class ErrataTests(unittest.TestCase):
    def setUp(self):
        reset()

    def test_boundary_refusal_and_conversion(self):
        delivered = Q(1.5, "t/t_CO2", "rock delivered", "doc A", "cited")
        dissolved = Q(1.03, "t/t_CO2", "olivine dissolved in mixed layer", "paper B", "cited")
        with self.assertRaises(BoundaryError):
            _ = delivered - dissolved
        with self.assertRaises(BoundaryError):
            _ = delivered.ratio(dissolved)

        # Explicit named conversion crosses the boundary cleanly.
        converted = convert(dissolved, 1 / 0.8, "t/t_CO2", "rock delivered", "80% mixed-layer dissolution", quiet=True)
        diff = delivered - converted
        self.assertEqual(diff.grade, "computed")
        self.assertAlmostEqual(diff.v, 1.5 - 1.03 / 0.8, places=6)

    def test_round_trip_records_residuals_without_hiding(self):
        self.assertTrue(round_trip("exact", 100.5, 100.0, tol=0.01, quiet=True))
        self.assertFalse(round_trip("mismatch", 115.0, 100.0, tol=0.01, quiet=True))
        ok, total = summary(quiet=True)
        self.assertEqual((ok, total), (1, 2))

    def test_swaps_exposes_interaction_range(self):
        # f(x, y) = x * y from (1, 1) -> (2, 10): exact shares depend on order!
        res = swaps(lambda x, y: x * y, {"x": 1, "y": 1}, {"x": 2, "y": 10}, quiet=True)
        # Order x then y: x adds +1 (1/19), y adds +18 (18/19).
        # Order y then x: y adds +9 (9/19), x adds +10 (10/19).
        self.assertAlmostEqual(res["x"]["min_share"], 1 / 19, places=6)
        self.assertAlmostEqual(res["x"]["max_share"], 10 / 19, places=6)
        self.assertAlmostEqual(res["y"]["min_share"], 9 / 19, places=6)
        self.assertAlmostEqual(res["y"]["max_share"], 18 / 19, places=6)
        # Mean (Shapley) shares always sum to 100%.
        self.assertAlmostEqual(res["x"]["mean_share"] + res["y"]["mean_share"], 1.0, places=6)

    def test_swaps_samples_when_many_keys(self):
        a = {f"k{i}": 0.0 for i in range(10)}
        b = {f"k{i}": 1.0 for i in range(10)}
        res = swaps(lambda **kw: sum(kw.values()), a, b, max_exact_keys=5, sample_orders=50, quiet=True)
        self.assertEqual(len(res), 10)
        for rec in res.values():
            self.assertAlmostEqual(rec["mean_share"], 0.1, places=6)


if __name__ == "__main__":
    unittest.main()
