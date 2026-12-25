"""Computes reference scores for examples/example.txt, independently of the TypeScript code.

Three inputs are set to 0, so that DMUs with zeros are covered as well. The scenario "negative"
also contains negative values.

The program solves the envelopment form. This script solves the multiplier form instead:

    improvement = min  p x_o - q y_o - w
                  s.t. p x_j - q y_j - w >= 0   for all j in the technology
                       W (p, q) >= 0,  p, q >= 0
                       w = 0 (CRS), free (VRS), <= 0 (NIRS), >= 0 (NDRS)

plus a normalization of (p, q) that defines the distance. The nonconvex technology is
evaluated by trying every benchmark.

Usage: pip install highspy && python make_reference.py > scores.json
"""
import json
from pathlib import Path

import highspy
import numpy as np

INF = highspy.kHighsInf
EXAMPLES = Path(__file__).parents[2] / "examples"


def read(name):
    lines = (EXAMPLES / name).read_text().splitlines()
    rows = [line.split("\t")[1:] for line in lines[1:]]
    return np.array([[float(cell or 0) for cell in row] for row in rows])


table = read("example.txt")
table[[4, 17, 32], 2] = 0  # clients {I} of F5, F18 and F33
X, Y = table[:, :3], table[:, 3:]
W = read("weights.txt")
N, M, S = len(X), 3, 2
ALL = list(range(N))


def minimize(cost, lower, upper, rows, row_lower, row_upper):
    """Returns the optimum, None if unbounded, nan if infeasible."""
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    h.setOptionValue("presolve", "off")
    lp = highspy.HighsLp()
    lp.num_col_, lp.num_row_ = len(cost), len(rows)
    lp.col_cost_, lp.col_lower_, lp.col_upper_ = cost, lower, upper
    lp.row_lower_, lp.row_upper_ = np.array(row_lower, float), np.array(row_upper, float)
    lp.a_matrix_.format_ = highspy.MatrixFormat.kRowwise
    rows = np.array(rows, float)
    lp.a_matrix_.start_ = np.arange(len(rows) + 1) * len(cost)
    lp.a_matrix_.index_ = np.tile(np.arange(len(cost)), len(rows))
    lp.a_matrix_.value_ = rows.ravel()
    h.passModel(lp)
    h.run()
    status = h.getModelStatus()
    if status == highspy.HighsModelStatus.kOptimal:
        return h.getInfo().objective_function_value
    if status == highspy.HighsModelStatus.kUnbounded:
        return None
    assert status == highspy.HighsModelStatus.kInfeasible, status
    return float("nan")


UNIT = np.r_[X.mean(0), Y.mean(0)]  # weights are scaled for numerical accuracy only


def improvement(o, technology, rts, weights, lower=None, normal=None):
    """Optimum of the multiplier form; `lower` bounds (p, q), `normal` (p, q) = 1."""
    net = np.c_[X, -Y, -np.ones(N)] / np.r_[UNIT, 1]
    rows = [net[j] for j in technology] + [np.r_[w / UNIT, 0] for w in weights]
    row_lower, row_upper = [0] * len(rows), [INF] * len(rows)
    if normal is not None:
        rows.append(np.r_[normal / UNIT, 0])
        row_lower.append(1)
        row_upper.append(1)
    low = np.r_[np.zeros(M + S) if lower is None else lower * UNIT, 0.0]
    high = np.full(M + S + 1, INF)
    low[-1], high[-1] = {"CRS": (0, 0), "VRS": (-INF, INF), "NIRS": (-INF, 0), "NDRS": (0, INF)}[rts]
    return minimize(net[o], low, high, rows, row_lower, row_upper)


def side(orientation):
    return np.r_[np.full(M, orientation != "OUT"), np.full(S, orientation != "IN")]


def to_score(gain, orientation):
    return {"IN": 1 - gain, "OUT": 1 + gain, "NON": gain}[orientation]


def convex(o, technology, rts, distance, orientation, weights, discretionary):
    own = np.r_[X[o], Y[o]]
    measured = side(orientation) & discretionary
    if distance == "RAD":
        gain = improvement(o, technology, rts, weights, normal=own * measured)
        return "big" if gain is None else to_score(gain, orientation)
    if distance == "ADD":
        gain = improvement(o, technology, rts, weights, lower=measured.astype(float))
        return "big" if gain is None else gain
    count = (measured & (own > 0)).sum()
    if count == 0:
        return np.nan
    if distance == "MAXAVG":
        lower = np.zeros(M + S)
        lower[measured & (own > 0)] = 1 / (count * own[measured & (own > 0)])
        gain = improvement(o, technology, rts, weights, lower=lower)
        return "big" if gain is None else to_score(gain, orientation)
    gains = []
    for k in np.flatnonzero(discretionary & (own > 0)):
        gain = improvement(o, technology, rts, weights, normal=own * (np.arange(M + S) == k))
        # An improvement by a negative amount is not allowed: the DMU lies outside.
        if gain is None or gain < -1e-9:
            return "big"
        if gain < 1e-9:
            return to_score(0, orientation)
        if measured[k] and not np.isnan(gain):
            gains.append(gain)
    return to_score(min(gains) / count, orientation)


def nonconvex(o, technology, distance, orientation, discretionary):
    own, sign = np.r_[X[o], Y[o]], np.r_[np.ones(M), -np.ones(S)]
    measured = side(orientation) & discretionary
    positive = measured & (own > 0)
    if distance != "ADD" and not positive.any():
        return np.nan
    gains = []
    for j in technology:
        slack = sign * (own - np.r_[X[j], Y[j]])
        relative = slack[positive] / own[positive]
        # The radial distance changes all measured factors, the negative ones for the worse.
        change = relative.min() * own * measured if distance == "RAD" else 0
        if (slack - change < -1e-9 * UNIT).any():
            continue
        gains.append({"RAD": relative.min, "ADD": slack[measured].sum, "MAXAVG": relative.mean}[distance]())
    if not gains:
        return "big"
    return max(gains) if distance == "ADD" else to_score(max(gains), orientation)


def without(o, technology):
    return [j for j in technology if j != o]


everything = np.full(M + S, True)
some_fixed = np.array([True, True, False, True, False])  # clients {IN}, satisfaction {ON}
first_half = list(range(30))
RTS = ["CRS", "VRS", "NIRS", "NDRS"]
ORIENTATIONS = ["IN", "OUT", "NON"]
result = {}


def table_for(name, distances, score):
    for distance in distances:
        for orientation in ORIENTATIONS:
            result.setdefault(name, {})[f"{distance} {orientation}"] = score(distance, orientation)


for rts in RTS:
    def scores(weights, discretionary, technology=ALL, exclude=False):
        return lambda d, t: [
            convex(o, without(o, technology) if exclude else technology, rts, d, t, weights, discretionary) for o in ALL]

    distances = ["RAD", "ADD", "MAXAVG", "MINAVG"]
    table_for(f"{rts} plain", distances, scores([], everything))
    table_for(f"{rts} weights", distances, scores(W, everything))
    table_for(f"{rts} nondiscretionary", distances, scores([], some_fixed))
    table_for(f"{rts} technology", distances, scores([], everything, technology=first_half))
    table_for(f"{rts} superefficiency", ["RAD"], scores([], everything, exclude=True))

FDH = ["RAD", "ADD", "MAXAVG"]
table_for("FDH plain", FDH, lambda d, t: [nonconvex(o, ALL, d, t, everything) for o in ALL])
table_for("FDH nondiscretionary", FDH, lambda d, t: [nonconvex(o, ALL, d, t, some_fixed) for o in ALL])
table_for("FDH technology", FDH, lambda d, t: [nonconvex(o, first_half, d, t, everything) for o in ALL])
table_for("FDH superefficiency", ["RAD"], lambda d, t: [nonconvex(o, without(o, ALL), d, t, everything) for o in ALL])

# Negative outputs with a negative mean, and two negative inputs
Y[:, 1] -= 120
X[[2, 9], 1] *= -1
for rts in RTS:
    table_for(f"{rts} negative", ["RAD", "ADD", "MAXAVG", "MINAVG"], scores([], everything))
table_for("FDH negative", FDH, lambda d, t: [nonconvex(o, ALL, d, t, everything) for o in ALL])

print("{" + ",\n".join(
    f"{json.dumps(name)}: {{" + ",\n ".join(
        f"{json.dumps(model)}: {json.dumps([v if v == 'big' else None if np.isnan(v) else float(f'{v:.10g}') for v in values])}"
        for model, values in models.items()) + "}"
    for name, models in result.items()) + "}")
