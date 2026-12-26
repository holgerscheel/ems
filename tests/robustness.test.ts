// Data on very different scales, and cases at the edge of the definitions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ConvexEvaluator } from "../src/dea/convex.ts";
import type { Dataset, ModelSpec } from "../src/dea/types.ts";
import { dataset, evaluate, example, exampleWeights, exampleWithNegatives, exampleWithZeros, highs, radialInputCRS, randomDataset, withFixed } from "./helpers.ts";

const ORIENTATIONS = ["IN", "OUT", "NON"] as const;
const random = randomDataset(150, 4, 3);

/** The same data in other units: every column is multiplied by its factor. */
const inUnits = (data: Dataset, input: (i: number) => number, output: (r: number) => number): Dataset => ({
  ...data, x: data.x.map(row => row.map((v, i) => v * input(i))), y: data.y.map(row => row.map((v, r) => v * output(r))),
});

for (const [name, data] of [["example", example], ["random data", random]] as const)
  for (const structure of ["convex", "nonconvex"] as const)
    test(`Additive scores follow a change of all units, ${structure}, ${name}`, () => {
      for (const returnsToScale of ["CRS", "VRS"] as const)
        for (const orientation of ORIENTATIONS) {
          const spec = { structure, returnsToScale, orientation, distance: "ADD" } as const;
          const wanted = evaluate(spec, { data });
          const size = Math.max(...wanted.map(r => r.score));
          for (const factor of [1e-10, 1e-5, 1e7, 1e10])
            evaluate(spec, { data: inUnits(data, () => factor, () => factor) }).forEach((result, o) => {
              const message = `${returnsToScale} ${orientation} ${factor} ${data.dmuNames[o]}`;
              assert.ok(Math.abs(result.score / factor - wanted[o].score) <= 1e-6 * size, message);
              assert.equal(result.status, wanted[o].status, message);
            });
        }
    });

test("One column in large units does not change which DMUs are inefficient", () => {
  for (const data of [example, random])
    for (const returnsToScale of ["CRS", "VRS"] as const)
      for (const orientation of ORIENTATIONS) {
        const spec = { returnsToScale, orientation, distance: "ADD" } as const;
        const inefficient = (d: Dataset) => evaluate(spec, { data: d }).map(r => r.status === "inefficient");
        const wanted = inefficient(data);
        for (const factor of [1e-8, 1e5, 1e8])
          assert.deepEqual(inefficient(inUnits(data, () => 1, r => (r === 0 ? factor : 1))), wanted, `${returnsToScale} ${orientation} ${factor}`);
      }
});

test("An error of the solver costs one DMU its score, not the whole run", () => {
  const throwing: typeof highs = Object.assign(Object.create(highs), {
    createModel: () => {
      const lp = highs.createModel();
      lp.run = () => { throw Object.assign(new Error("run failed"), { name: "HighsError" }); };
      return lp;
    },
  });
  const job = { label: "", evaluation: [0], technology: [0, 1, 2] };
  assert.equal(new ConvexEvaluator(throwing, radialInputCRS, example, null, job).evaluate(0).status, "solver failed");
});

test("Additive: a positive score means inefficient, even if other slacks have no limit", () => {
  // With CRS or NDRS, C produces any amount of output without input.
  const data = dataset(1, [[2, 1], [1, 1], [0, 1]]);
  for (const returnsToScale of ["CRS", "NDRS"] as const) {
    const results = evaluate({ distance: "ADD", returnsToScale }, { data });
    assert.deepEqual(results.map(r => r.status), ["inefficient", "inefficient", "weakly efficient"]);
    results.forEach((r, o) => assert.ok(Math.abs(r.score - data.x[o][0]) < 1e-9 && Math.abs(r.inputSlacks[0] - data.x[o][0]) < 1e-9));
    assert.ok(results.every(r => Number.isNaN(r.outputSlacks[0])));
  }
  // The restriction forces the weight of an output or input to 0.
  const without = { IN: { wp: [[0, 0, 0]], wq: [[0, -1]] }, OUT: { wp: [[0, 0, -1]], wq: [[0, 0]] } };
  for (const orientation of ["IN", "OUT"] as const) {
    const results = evaluate({ distance: "ADD", orientation, returnsToScale: "VRS", restrictWeights: true },
      { weights: { name: "w", rowNames: ["1"], ...without[orientation] } });
    for (const { score, status } of results) assert.equal(status, score > 1e-4 ? "inefficient" : "weakly efficient");
    assert.ok(results.some(r => r.status === "inefficient") && results.some(r => r.status !== "inefficient"));
  }
});

test("Without a positive measured factor there is no score, inside or outside the technology", () => {
  const noInput = dataset(1, [[0, 1], [1, 1]]);
  const noOutput = dataset(1, [[1, 0], [2, 3], [4, 5]]);
  for (const structure of ["convex", "nonconvex"] as const) {
    const spec: Partial<ModelSpec> = { structure, returnsToScale: "VRS" };
    for (const distance of ["RAD", "MAXAVG"] as const)
      assert.equal(evaluate({ ...spec, distance }, { data: noInput, technology: [1], evaluation: [0] })[0].status, "undefined");
    for (const superefficiency of [false, true]) {
      assert.equal(evaluate({ ...spec, superefficiency }, { data: noInput })[0].status, "undefined");
      assert.equal(evaluate({ ...spec, superefficiency, orientation: "OUT" }, { data: noOutput })[0].status, "undefined");
    }
  }
});

test("FDH: rounding errors in the data do not make a DMU inefficient", () => {
  const spec = { structure: "nonconvex", distance: "ADD" } as const;
  const [a, b] = evaluate(spec, { data: dataset(1, [[0.3, 1], [0.1 + 0.2, 1]]) });
  assert.deepEqual([a.status, b.status, b.score], ["efficient", "efficient", 0]);
  // The slack of the output is still found.
  const [, c] = evaluate(spec, { data: dataset(1, [[0.3, 2], [0.1 + 0.2, 1]]) });
  assert.equal(c.status, "weakly efficient");
});

test("The growing reference set gives the same scores as the LP with all DMUs", () => {
  const cases = [
    [example, null], [example, exampleWeights], [exampleWithZeros, null], [exampleWithNegatives, null],
    [withFixed(example, "cost"), null], [random, null],
  ] as const;
  for (const [data, weights] of cases) {
    const all = data.dmuNames.map((_, j) => j);
    const job = { label: "", evaluation: all, technology: all };
    for (const returnsToScale of ["CRS", "VRS", "NIRS", "NDRS"] as const)
      for (const distance of ["RAD", "ADD", "MAXAVG", "MINAVG"] as const)
        for (const orientation of ORIENTATIONS) {
          const spec = { ...radialInputCRS, returnsToScale, distance, orientation, restrictWeights: weights !== null };
          const growing = new ConvexEvaluator(highs, spec, data, weights, job);
          const complete = new ConvexEvaluator(highs, spec, data, weights, job, all);
          for (const o of all.filter(o => o % 4 === 0)) { // every fourth DMU, to save time
            const [a, b] = [growing.evaluate(o), complete.evaluate(o)];
            const message = `${returnsToScale} ${distance} ${orientation} ${data.dmuNames[o]}: ${a.score} instead of ${b.score}`;
            assert.equal(a.status, b.status, message);
            assert.ok(Object.is(a.score, b.score) || Math.abs(a.score - b.score) <= 1e-6 * Math.max(1, Math.abs(b.score)), message);
          }
        }
  }
});
