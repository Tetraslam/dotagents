"""Minimal Errata core: quantities with a unit, a system boundary, a source, and an evidence grade.

Rules enforced in code:
- Q + Q, Q - Q, and Q.ratio(Q) require identical unit AND boundary (BoundaryError otherwise).
- Crossing a boundary requires an explicit, named convert() call.
- round_trip() compares a recomputed number against a published one and records
  the residual. Never fit a free parameter to close a residual.
- swaps() measures single-assumption swaps and all-order attribution ranges so
  non-linear interactions are exposed rather than hidden by one ordering.
"""

from dataclasses import dataclass
from itertools import permutations
from math import factorial
import random

VALID_GRADES = ("measured", "cited", "computed", "inferred", "guessed")


class BoundaryError(Exception):
    pass


@dataclass(frozen=True)
class Q:
    v: float
    unit: str
    boundary: str
    src: str = ""
    grade: str = "cited"  # measured | cited | computed | inferred | guessed

    def __post_init__(self):
        if self.grade not in VALID_GRADES:
            raise ValueError(f"invalid grade {self.grade!r}; expected one of {VALID_GRADES}")

    def _same(self, o: "Q"):
        if not isinstance(o, Q):
            raise TypeError(f"expected Q, got {type(o).__name__}")
        if (self.unit, self.boundary) != (o.unit, o.boundary):
            raise BoundaryError(
                f"refuse to merge [{self.unit} | {self.boundary}] with [{o.unit} | {o.boundary}]"
            )

    def __add__(self, o: "Q") -> "Q":
        self._same(o)
        return Q(self.v + o.v, self.unit, self.boundary, "sum", "computed")

    def __sub__(self, o: "Q") -> "Q":
        self._same(o)
        return Q(self.v - o.v, self.unit, self.boundary, "diff", "computed")

    def ratio(self, o: "Q") -> float:
        self._same(o)
        return self.v / o.v


def convert(q: Q, factor: float, unit: str, boundary: str, why: str, quiet: bool = False) -> Q:
    """The only way to cross a boundary or unit. Logs `why` so it can be audited."""
    if not quiet:
        print(f"    convert: [{q.unit} | {q.boundary}] -> [{unit} | {boundary}]  x{factor:.4g}  ({why})")
    return Q(q.v * factor, unit, boundary, why, "computed")


RESULTS: list[tuple[str, bool, float]] = []


def reset():
    RESULTS.clear()


def round_trip(label: str, recomputed: float, published: float, tol: float = 0.01, quiet: bool = False) -> bool:
    resid = recomputed - published
    rel = resid / published if published else float("nan")
    ok = abs(rel) <= tol
    RESULTS.append((label, ok, rel))
    if not quiet:
        tag = "OK " if ok else "RESIDUAL"
        print(
            f"  [{tag}] {label}: recomputed {recomputed:,.4g} vs published {published:,.4g}"
            f"  (unexplained {resid:+,.4g}, {rel:+.2%})"
        )
    return ok


def swaps(
    f,
    a: dict,
    b: dict,
    label_fmt: str = "{:,.4g}",
    max_exact_keys: int = 8,
    sample_orders: int = 2000,
    seed: int = 0,
    quiet: bool = False,
) -> dict[str, dict[str, float]]:
    """Swap each differing assumption from side A to side B, one at a time and across orderings.

    Returns {key: {"single": val, "min_share": ..., "max_share": ..., "mean_share": ...}}.
    A wide min..max share range exposes multiplicative/non-linear interaction.
    """
    keys = [k for k in a if k in b and a[k] != b[k]]
    fa, fb = f(**a), f(**b)
    gap = fb - fa
    if not quiet:
        print(f"  A = {label_fmt.format(fa)}   B = {label_fmt.format(fb)}   gap = {label_fmt.format(gap)}")

    if not keys:
        return {}

    if len(keys) <= max_exact_keys:
        orders = list(permutations(keys))
        exact = True
    else:
        rng = random.Random(seed)
        orders = []
        for _ in range(sample_orders):
            perm = list(keys)
            rng.shuffle(perm)
            orders.append(tuple(perm))
        exact = False

    shares: dict[str, list[float]] = {k: [] for k in keys}
    for order in orders:
        cur = dict(a)
        prev = fa
        for k in order:
            cur[k] = b[k]
            now = f(**cur)
            shares[k].append((now - prev) / gap if gap != 0 else 0.0)
            prev = now

    out: dict[str, dict[str, float]] = {}
    for k in keys:
        one = f(**{**a, k: b[k]})
        vals = shares[k]
        rec = {
            "single": one,
            "min_share": min(vals),
            "max_share": max(vals),
            "mean_share": sum(vals) / len(vals),
        }
        out[k] = rec
        if not quiet:
            suffix = "" if exact else f" (~{len(orders)} of {factorial(len(keys))} orders)"
            print(
                f"    swap only {k:<22} {a[k]!s:>10} -> {b[k]!s:<10} gives {label_fmt.format(one)}"
                f"   share: {rec['min_share']:+.0%} .. {rec['max_share']:+.0%}"
                f" (mean {rec['mean_share']:+.0%}){suffix}"
            )
    return out


def summary(quiet: bool = False) -> tuple[int, int]:
    ok = sum(1 for _, o, _ in RESULTS if o)
    total = len(RESULTS)
    if not quiet:
        resids = ", ".join(f"{l} ({r:+.1%})" for l, o, r in RESULTS if not o)
        tail = resids if resids else "none"
        print(f"\n  round-trips: {ok}/{total} within tolerance; unexplained residuals: {tail}")
    return ok, total
