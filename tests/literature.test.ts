// Examples from the literature.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dataset, evaluate, malmquist } from "./helpers.ts";

const near = (actual: number, expected: number, tolerance: number, message: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} instead of ${expected}`);

test("Cooper, Seiford, Tone (2000), one input and one output: CCR scores", () => {
  const data = dataset(1, [[2, 1], [3, 3], [3, 2], [4, 3], [5, 4], [5, 2], [6, 3], [8, 5]]);
  const expected = [0.5, 1, 0.667, 0.75, 0.8, 0.4, 0.5, 0.625];
  evaluate({}, { data }).forEach(({ score }, o) => near(score, expected[o], 0.0005, data.dmuNames[o]));
});

test("Cooper, Seiford, Tone (2000), two inputs and one output: CCR scores and a weakly efficient DMU", () => {
  const data = dataset(2, [[4, 3, 1], [7, 3, 1], [8, 1, 1], [4, 2, 1], [2, 4, 1], [10, 1, 1]]);
  const expected = [0.8571, 0.6316, 1, 1, 1, 1];
  const results = evaluate({}, { data });
  results.forEach(({ score }, o) => near(score, expected[o], 0.00005, data.dmuNames[o]));
  const f = results[5];
  assert.equal(f.status, "weakly efficient");
  near(f.inputSlacks[0], 2, 1e-6, "slack of F");
});

test("Andersen, Petersen (1993): superefficiency scores", () => {
  const data = dataset(2, [[2, 12, 1], [2, 8, 1], [5, 5, 1], [10, 4, 1], [10, 6, 1]]);
  const expected = [1, 1.32, 1.2, 1.25, 0.75];
  evaluate({ superefficiency: true }, { data }).forEach(({ score }, o) => near(score, expected[o], 0.005, data.dmuNames[o]));
});

// Example of the DEAP 2.1 guide (Coelli 1996) and of Coelli et al. (2005), chapter 11: five firms,
// three years. Firm 3 in year 2 scores 1.333 on the technology of year 1, so scores across periods
// must not be cut off at 100%. Otherwise its index would be 1.155.
test("Coelli (1996): Malmquist index and the distances it is made of", () => {
  const data = dataset(1, [
    [2, 1], [4, 2], [3, 3], [5, 4], [6, 5],
    [2, 1], [4, 3], [3, 4], [5, 3], [5, 5],
    [2, 1], [4, 3], [3, 4], [5, 3], [5, 5],
  ]);
  const expected = [
    { oldOnNew: [0.375, 0.375, 0.75, 0.6, 0.625], newOnOld: [0.5, 0.75, 1.333, 0.6, 1], index: [1, 1.5, 1.333, 0.75, 1.2] },
    { oldOnNew: [0.375, 0.563, 1, 0.45, 0.75], newOnOld: [0.375, 0.563, 1, 0.45, 0.75], index: [1, 1, 1, 1, 1] },
  ];
  // With constant returns to scale both orientations give the same distances.
  for (const orientation of ["IN", "OUT"] as const)
    malmquist(data, 3, orientation).forEach((actual, t) => {
      for (const key of ["oldOnNew", "newOnOld", "index"] as const)
        actual[key].forEach((value, k) =>
          near(value, expected[t][key][k], 0.000501, `${orientation}, ${key}, firm ${k + 1}, year ${t + 1} to ${t + 2}`));
    });
});
