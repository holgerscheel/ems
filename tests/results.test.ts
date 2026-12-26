// Checks intensities, slacks, factors and weights. They need not be unique, so the tests check
// the conditions that every optimal solution meets.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Dataset, Distance, DmuResult, ModelSpec, Orientation, ReturnsToScale } from "../src/dea/types.ts";
import { diagnose } from "../src/dea/diagnose.ts";
import { columnMean } from "../src/dea/convex.ts";
import { createEvaluator } from "../src/dea/evaluator.ts";
import { resultTable } from "../src/ui/resultTable.ts";
import { defaultFormat } from "../src/ui/format.ts";
import { dataset, evaluate, example, exampleWeights, exampleWithNegatives, exampleWithZeros, highs, radialInputCRS, randomDataset, withFixed, type Scenario } from "./helpers.ts";

const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
const dot = (a: number[], b: number[]) => total(a.map((value, k) => value * b[k]));
const close = (a: number, b: number, scale: number, message: string) =>
  assert.ok(Math.abs(a - b) <= 1e-5 * (1 + Math.abs(scale)), `${message}: ${a} instead of ${b}`);

/** X or Y after the improvement given by the score or the factors. */
function target(own: number[], isInput: boolean, factors: number[], result: DmuResult, data: Dataset, distance: Distance, orientation: Orientation) {
  return own.map((value, k) => {
    const { discretionary } = (isInput ? data.inputs : data.outputs)[k];
    const measured = discretionary && orientation !== (isInput ? "OUT" : "IN");
    if (!measured || distance === "ADD") return value;
    const factor = distance === "RAD" ? result.score : factors[k];
    if (Number.isNaN(factor)) return value;
    return value * (orientation !== "NON" ? factor : isInput ? 1 - factor : 1 + factor);
  });
}

const random = randomDataset(120, 3, 2);
/** A restriction that links an input and an output: the weight of cost is at least half that of revenue */
const linkedWeights = { name: "linked", rowNames: ["LinkA"], wp: [[1, 0, 0]], wq: [[-0.5, 0]] };
const datasets = [example, exampleWithNegatives, exampleWithZeros, withFixed(exampleWithZeros, "clients", "satisfaction"), random];

for (const distance of ["RAD", "ADD", "MAXAVG", "MINAVG"] as const)
  for (const orientation of ["IN", "OUT", "NON"] as const)
    for (const rts of ["CRS", "VRS", "NIRS", "NDRS"] as const) {
      const spec = { distance, orientation, returnsToScale: rts as ReturnsToScale };

      test(`${rts} ${distance} ${orientation}: benchmarks and slacks lead to the target`, () => {
        for (const data of datasets)
          evaluate(spec, { data }).forEach((result, o) => {
            const lambda = result.benchmarks.map(b => b.lambda);
            const mix = (rows: number[][], k: number) => dot(lambda, result.benchmarks.map(b => rows[b.dmu][k]));
            const X = target(data.x[o], true, result.inputFactors, result, data, distance, orientation);
            const Y = target(data.y[o], false, result.outputFactors, result, data, distance, orientation);
            X.forEach((value, i) => close(mix(data.x, i) + result.inputSlacks[i], value, data.x[o][i], `${data.dmuNames[o]} input ${i}`));
            Y.forEach((value, r) => close(mix(data.y, r) - result.outputSlacks[r], value, data.y[o][r], `${data.dmuNames[o]} output ${r}`));
            if (rts === "VRS") close(total(lambda), 1, 1, "Σλ");
            if (rts === "NIRS") assert.ok(total(lambda) <= 1 + 1e-5);
            if (rts === "NDRS") assert.ok(total(lambda) >= 1 - 1e-5);
          });
      });

      test(`${rts} ${distance} ${orientation}: weights prove the score`, () => {
        for (const [data, weights] of [...datasets.map(d => [d, null] as const), [exampleWithZeros, exampleWeights] as const, [example, linkedWeights] as const])
          evaluate({ ...spec, restrictWeights: weights !== null }, { data, weights }).forEach((result, o) => {
            const { inputWeights: p, outputWeights: q, score } = result;
            const loss = (j: number) => dot(p, data.x[j]) - dot(q, data.y[j]);
            // Best possible scale term w for these weights, see make_reference.py.
            const lowest = Math.min(...data.x.map((_, j) => loss(j)));
            const w = { CRS: 0, VRS: lowest, NIRS: Math.min(0, lowest), NDRS: Math.max(0, lowest) }[rts];
            const size = dot(p, data.x[o]) + dot(q, data.y[o]);
            assert.ok(lowest >= w - 1e-5 * (1 + size), `${data.dmuNames[o]}: weights are not feasible`);
            weights?.wp.forEach((wp, k) => {
              const terms = [...wp.map((c, i) => c * p[i]), ...weights.wq[k].map((c, r) => c * q[r])];
              assert.ok(total(terms) >= -1e-6 * (1 + total(terms.map(Math.abs))), `restriction ${k}`);
            });

            let improvement = distance === "ADD" || orientation === "NON" ? score : Math.abs(score - 1);
            if (distance === "MINAVG") {
              const factors = [...result.inputFactors, ...result.outputFactors].filter(f => !Number.isNaN(f));
              improvement *= factors.length;
            }
            close(loss(o) - w, improvement, size, `${data.dmuNames[o]}: improvement`);
          });
      });
    }

test("A large dataset gives the same result with any technology that contains the benchmarks", () => {
  const data = randomDataset(400, 3, 3);
  evaluate({ returnsToScale: "VRS" }, { data, evaluation: [3, 50, 399] }).forEach((result, k) => {
    const o = [3, 50, 399][k];
    const technology = [...new Set([o, ...result.benchmarks.map(b => b.dmu)])];
    const [again] = evaluate({ returnsToScale: "VRS" }, { data, evaluation: [o], technology });
    close(again.score, result.score, 1, data.dmuNames[o]);
  });
});

test("All distances agree on which DMUs are efficient", () => {
  for (const returnsToScale of ["CRS", "VRS", "NIRS", "NDRS"] as const) {
    const lists = (["RAD", "ADD", "MAXAVG"] as const).flatMap(distance => (["IN", "OUT", "NON"] as const).map(orientation =>
      evaluate({ distance, orientation, returnsToScale }, { data: exampleWithZeros }).flatMap((r, o) => (r.status === "efficient" ? [o] : [])).join()));
    for (const list of lists) assert.equal(list, lists[0], returnsToScale);
  }
});

test("Negative values: what the scores can and cannot tell", () => {
  // Neither A nor B dominates the other. The radial distance shrinks the input −1 of A to −0.5.
  const costs = dataset(2, [[2, -1, 1], [1, -0.5, 1]]);
  const [a] = evaluate({ returnsToScale: "VRS" }, { data: costs });
  assert.deepEqual([a.score, a.status], [0.5, "inefficient"]);
  for (const distance of ["ADD", "MAXAVG", "MINAVG"] as const)
    assert.equal(evaluate({ returnsToScale: "VRS", distance }, { data: costs })[0].status, "efficient", distance);
  const [hull] = evaluate({ structure: "nonconvex" }, { data: costs });
  assert.deepEqual([hull.score, hull.status], [0.5, "inefficient"]);

  // A produces without input. With CRS it can be scaled up without limit, so nobody has a score.
  const free = dataset(1, [[-1, 1], [2, 2]]);
  assert.deepEqual(evaluate({}, { data: free }).map(r => r.status), ["undefined", "undefined"]);

  // Additive scores with VRS do not depend on the origin of the data.
  const scores = (data: Dataset) => evaluate({ returnsToScale: "VRS", distance: "ADD", orientation: "NON" }, { data }).map(r => r.score);
  const moved = scores({ ...example, y: example.y.map(([revenue, satisfaction]) => [revenue, satisfaction - 120]) });
  scores(example).forEach((score, o) => close(moved[o], score, score, example.dmuNames[o]));
});

test("FDH rejects distances that it cannot compute", () => {
  assert.throws(() => evaluate({ structure: "nonconvex", distance: "MINAVG" }), /MINAVG is not available/);
  assert.throws(() => evaluate({ structure: "nonconvex", distance: "NEW" as Distance }), /NEW is not available/);
});

test("Slacks in non-discretionary factors do not make a DMU inefficient", () => {
  // B differs from A only in x1, which it cannot control.
  const pair = withFixed(dataset(2, [[2, 2, 1], [2, 5, 1]]), "x1");
  for (const distance of ["RAD", "ADD", "MAXAVG"] as const)
    for (const orientation of ["IN", "NON"] as const) {
      const [b] = evaluate({ distance, orientation }, { data: pair, evaluation: [1], technology: [0] });
      assert.equal(b.status, "efficient", `${distance} ${orientation}`);
      close(b.inputSlacks[1], 3, 1, "slack");
    }

  // Whole numbers give many ties, so that slacks are often not unique.
  const { x, y } = randomDataset(60, 3, 2);
  const ties = withFixed(dataset(3, x.map((row, j) => [...row, ...y[j]].map(v => 1 + Math.round(v) % 5))), "x1", "y0");
  for (const returnsToScale of ["CRS", "VRS", "NIRS", "NDRS"] as const)
    for (const orientation of ["IN", "OUT", "NON"] as const) {
      const statuses = (distance: Distance) => evaluate({ distance, orientation, returnsToScale }, { data: ties }).map(r => r.status);
      assert.deepEqual(statuses("ADD"), statuses("MAXAVG"), `${returnsToScale} ${orientation}`);
    }
});

// Input x and output y. A and B are efficient (VRS), C is weakly efficient, D is inefficient.
const small = dataset(1, [[2, 2], [4, 5], [6, 5], [4, 2]]);

test("Weakly efficient DMUs are recognized", () => {
  const status = (orientation: Orientation) =>
    evaluate({ returnsToScale: "VRS", orientation }, { data: small }).map(r => r.status);
  assert.deepEqual(status("OUT"), ["efficient", "efficient", "weakly efficient", "inefficient"]);
  assert.deepEqual(status("IN"), ["efficient", "efficient", "inefficient", "inefficient"]);
});

test("minAverage gives a DMU on the boundary the efficient score", () => {
  // C cannot increase its output, so it lies on the boundary although it could save input.
  const [, , c] = evaluate({ returnsToScale: "VRS", distance: "MINAVG", orientation: "IN" }, { data: small });
  assert.equal(c.score, 1);
  assert.equal(c.status, "weakly efficient");
});

test("Superefficiency: big, scores above 1 and unchanged inefficient DMUs", () => {
  const spec = { returnsToScale: "VRS", superefficiency: true } as const;
  const [a, b, c, d] = evaluate(spec, { data: small });
  close(a.score, 2, 1, "A"); // needs twice its input before B can replace it
  close(b.score, 1.5, 1, "B");
  assert.deepEqual([a, b, c, d].map(r => r.status), ["efficient", "efficient", "inefficient", "inefficient"]);
  const best = evaluate(spec, { data: dataset(1, [[2, 2], [4, 5]]) })[1];
  assert.equal(best.score, Infinity);
  // With q = 1/5 it has the value 1, the other DMU only 2/5, and its input does not matter.
  close(best.inputWeights[0], 0, 0, "input weight");
  close(best.outputWeights[0], 0.2, 0, "output weight");
});

/**
 * Weights for a score "big" must separate the DMU from the technology, see bigScore() in
 * convex.ts, and be scaled. Returns how many big scores were checked.
 */
function checkBigScores(spec: Partial<ModelSpec>, scenario: Scenario): number {
  const { data = example, weights: restrictions } = scenario;
  const all = data.dmuNames.map((_, j) => j);
  const { technology = all } = scenario;
  let count = 0;
  evaluate(spec, scenario).forEach(({ score, inputWeights: p, outputWeights: q }, o) => {
    if (score !== Infinity) return;
    count++;
    const name = `${JSON.stringify(spec)} ${data.dmuNames[o]}`;
    const net = (j: number) => dot(q, data.y[j]) - dot(p, data.x[j]);
    const others = Math.max(...technology.filter(j => !(spec.superefficiency && j === o)).map(net));

    // The best w is as large as the other DMUs and the returns to scale allow.
    const w = { CRS: 0, VRS: -others, NIRS: Math.min(0, -others), NDRS: Math.max(0, -others) }[spec.returnsToScale ?? "CRS"];
    assert.ok(others + w < 1e-6, `${name}: another DMU has a positive value`);
    assert.ok(net(o) + w > 1e-6, `${name}: the DMU has no positive value`);
    assert.ok([...p, ...q].every(weight => weight >= 0), `${name}: negative weight`);

    const own = [dot(q, data.y[o]), dot(p, data.x[o])];
    close(own.find(v => v > 1e-6) ?? 1, 1, 1, `${name}: scale`);
    if (spec.distance === "RAD") {
      const { factors, weights, amounts } = spec.orientation === "OUT"
        ? { factors: data.outputs, weights: q, amounts: data.y[o] }
        : { factors: data.inputs, weights: p, amounts: data.x[o] };
      factors.forEach(({ discretionary }, k) => {
        if (discretionary) assert.ok(weights[k] * amounts[k] < 1e-6, `${name}: measured side is not 0`);
      });
    }
    restrictions?.rowNames.forEach((_, k) => {
      const row = dot(restrictions.wp[k], p) + dot(restrictions.wq[k], q);
      assert.ok(row > -1e-6 * Math.max(...p, ...q), `${name}: restriction ${k + 1} violated`);
    });
  });
  return count;
}

const firstHalf = { technology: Array.from({ length: 30 }, (_, j) => j) };
const bigScenarios: Record<string, Scenario> = {
  plain: { data: exampleWithZeros },
  "non-discretionary factors": { data: withFixed(exampleWithZeros, "clients", "satisfaction") },
  "weights restrictions": { data: exampleWithZeros, weights: exampleWeights },
};
for (const [name, scenario] of Object.entries(bigScenarios))
  test(`Weights for a big score separate the DMU from all others, ${name}`, () => {
    let count = 0;
    for (const returnsToScale of ["CRS", "VRS", "NIRS", "NDRS"] as const)
      for (const orientation of ["IN", "OUT", "NON"] as const) {
        const spec = { returnsToScale, orientation, restrictWeights: scenario.weights !== undefined };
        count += checkBigScores({ ...spec, distance: "RAD", superefficiency: true }, scenario);
        for (const distance of ["RAD", "ADD", "MAXAVG", "MINAVG"] as const)
          count += checkBigScores({ ...spec, distance }, { ...scenario, ...firstHalf });
      }
    assert.ok(count >= 20, `only ${count} big scores`);
  });

test("Nonconvex technology: benchmarks and dominance lists", () => {
  const [a, b, c, d] = evaluate({ structure: "nonconvex" }, { data: small });
  assert.deepEqual([a, b, c, d].map(r => r.status), ["efficient", "efficient", "inefficient", "inefficient"]);
  assert.deepEqual(d.benchmarks, [{ dmu: 0, lambda: 1 }]);
  assert.deepEqual(d.dominatedBy, { count: 2, dmus: [0, 1] });
  assert.deepEqual(b.dominates, { count: 2, dmus: [2, 3] });
  assert.equal(d.score, 0.5);
});

test("A DMU without any input has no input oriented score", () => {
  const data = dataset(1, [[2, 2], [0, 1], [4, 5]]);
  for (const distance of ["RAD", "MAXAVG", "MINAVG"] as const)
    assert.equal(evaluate({ distance, returnsToScale: "VRS" }, { data })[1].status, "undefined", distance);
});

test("Restrictions that rule out a weight leave its slack open", () => {
  // -p_2 >= 0 forces the second input weight to zero.
  const data = dataset(2, [[2, 9, 2], [4, 1, 2]]);
  const weights = { name: "w", rowNames: ["1"], wp: [[0, -1]], wq: [[0]] };
  const [a, b] = evaluate({ restrictWeights: true }, { data, weights });
  assert.equal(a.status, "weakly efficient");
  assert.ok(a.inputSlacks.every(Number.isNaN));
  close(b.score, 0.5, 1, "B");
});

/** HiGHS, but after `successes` runs the next `failures` runs end without a result. */
function unreliableHighs(failures: number, successes = 0): typeof highs {
  let runs = 0;
  const createModel = () => {
    const lp = highs.createModel();
    const { run, getModelStatus } = lp;
    lp.run = () => { runs++; return run.call(lp); };
    lp.getModelStatus = () => (runs > successes && runs <= successes + failures ? highs.constants.modelStatus.solveError : getModelStatus.call(lp));
    return lp;
  };
  return Object.assign(Object.create(highs), { createModel });
}

test("A solver failure is not mistaken for an undefined score", () => {
  const job = { label: "", evaluation: [0, 1, 2, 3], technology: [0, 1, 2, 3] };
  for (const distance of ["RAD", "ADD", "MAXAVG", "MINAVG"] as const) {
    const spec = { ...radialInputCRS, distance };
    const wanted = evaluate(spec, { data: small });
    const run = (failures: number) => {
      const evaluator = createEvaluator(unreliableHighs(failures), spec, small, null, job);
      return job.evaluation.map(o => evaluator.evaluate(o));
    };
    // A fresh start and then the way through makeFeasible() rescue the DMU.
    for (const failures of [1, 2, 3])
      run(failures).forEach(({ status, score }, o) => {
        assert.equal(status, wanted[o].status, `${distance}, ${failures} failures`);
        close(score, wanted[o].score, 1, `${distance}, ${failures} failures`);
      });
    // Four failures in a row are too many, but only for the first DMU.
    const results = run(4);
    assert.deepEqual(results.map(r => r.status), ["solver failed", ...wanted.slice(1).map(r => r.status)], distance);
    const { rows } = resultTable(small, spec, job, results, defaultFormat);
    assert.deepEqual(rows[0].cells.slice(0, 4), ["A", "–", "solver failed", ""], distance);
  }
});

test("A diagnosis contains the log of the solver and an LP with the same optimum", () => {
  const job = { label: "", evaluation: [3], technology: example.dmuNames.map((_, j) => j) };
  const variants: Partial<ModelSpec>[] = [
    {}, { returnsToScale: "VRS", superefficiency: true }, { distance: "ADD", orientation: "OUT" }, { distance: "MAXAVG", restrictWeights: true },
  ];
  for (const variant of variants) {
    const spec = { ...radialInputCRS, ...variant };
    const [{ score }] = evaluate(spec, { evaluation: [3], weights: exampleWeights });
    const { log, lps } = diagnose(highs, spec, example, exampleWeights, job, 3);
    assert.match(log, new RegExp(`score: ${score}`));
    assert.match(log, /First objective, LP with \d+ variables[^]*Model status +: Optimal/);
    assert.equal(lps.length, 1);
    assert.match(lps[0], /lambda_\d+/);
    assert.match(lps[0], /p_1:/);
    const { ObjectiveValue } = highs.solve(lps[0]);
    // The additive objective is divided by the largest mean of the outputs.
    const unit = spec.distance === "ADD" ? Math.max(...example.outputs.map((_, r) => columnMean(example.y, r))) : 1;
    if (spec.distance !== "MAXAVG") close(Math.abs(ObjectiveValue) * unit, score, score, JSON.stringify(variant));
  }
});

test("A diagnosis also explains big scores, solver failures and minAverage", () => {
  const all = { label: "", evaluation: [1], technology: [0, 1] };
  const pair = dataset(1, [[2, 2], [4, 5]]);
  const superefficient = { ...radialInputCRS, returnsToScale: "VRS" as const, superefficiency: true };
  const big = diagnose(highs, superefficient, pair, null, all, 1);
  assert.match(big.log, /score: big[^]*Search for a feasible solution/);

  const failed = diagnose(unreliableHighs(4), radialInputCRS, pair, null, all, 1);
  assert.match(failed.log, /solver failed, score: none[^]*second attempt[^]*=== The solver failed/);
  assert.equal(failed.lps.length, 1);

  // Here only the second objective fails, so the file has to hold its LP.
  const second = diagnose(unreliableHighs(2, 1), radialInputCRS, pair, null, all, 1);
  assert.match(second.log, /solver failed, score: none[^]*Second objective[^]*=== The solver failed/);
  assert.equal(second.lps.length, 1);
  assert.match(second.lps[0], /obj:.*s_in_1/);

  const average = diagnose(highs, { ...radialInputCRS, distance: "MINAVG" }, example, null, { ...all, technology: [0, 1, 2, 3, 4, 5, 6, 7] }, 1);
  assert.ok(average.lps.length >= 1);
});
