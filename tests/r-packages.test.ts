// Compares results with the R packages Benchmarking and deaR, see reference/make_r_reference.R.
import assert from "node:assert/strict";
import { test } from "node:test";
import { columnMean } from "../src/dea/convex.ts";
import type { Distance, DmuResult, ModelSpec, Orientation, ReturnsToScale, WeightsRestrictions } from "../src/dea/types.ts";
import { evaluate, exampleWithZeros as example, file, malmquist, withFixed, type Scenario } from "./helpers.ts";

const unitX = example.inputs.map((_, i) => columnMean(example.x, i));
const unitY = example.outputs.map((_, r) => columnMean(example.y, r));

/** 0.5 <= p_i / p_1 <= 2 and 0.5 <= q_r / q_1 <= 2, for weights of data divided by the column means */
function weightRatios(): WeightsRestrictions {
  const ratios = (unit: number[]) =>
    unit.slice(1).flatMap((_, k) => {
      const row = (first: number, other: number) =>
        unit.map((u, c) => (c === 0 ? first * u : c === k + 1 ? other * u : 0));
      return [row(-0.5, 1), row(2, -1)];
    });
  const inputs = ratios(unitX);
  const outputs = ratios(unitY);
  return {
    name: "ratios",
    rowNames: [...inputs, ...outputs].map((_, k) => `${k}`),
    wp: [...inputs, ...outputs.map(() => unitX.map(() => 0))],
    wq: [...inputs.map(() => unitY.map(() => 0)), ...outputs],
  };
}

const slackSum = ({ inputSlacks, outputSlacks }: DmuResult) =>
  inputSlacks.reduce((total, s, i) => total + s / unitX[i], 0) +
  outputSlacks.reduce((total, s, r) => total + s / unitY[r], 0);

const scenarios: Record<string, Scenario & Partial<ModelSpec>> = {
  plain: {},
  "slack sum": {},
  superefficiency: { superefficiency: true },
  nondiscretionary: { data: withFixed(example, "clients", "satisfaction") },
  "weight ratios": { weights: weightRatios(), restrictWeights: true },
};

/** The 48 DMUs taken as 16 DMUs in 3 periods */
function assertMalmquist(orientation: "IN" | "OUT", expected: (number | null)[]): void {
  const actual = malmquist(example, 3, orientation).flatMap(({ index }) => index);
  assert.equal(actual.length, expected.length);
  actual.forEach((value, k) => {
    const wanted = expected[k];
    // An index does not exist if a DMU cannot be projected onto the other period's technology.
    if (wanted === null) assert.ok(!(value > 0 && value < Infinity), `index ${k + 1}: ${value} instead of none`);
    else assert.ok(Math.abs(value - wanted) <= 1e-6 * wanted, `index ${k + 1}: ${value} instead of ${wanted}`);
  });
}

const reference: Record<string, (number | null)[]> = JSON.parse(file("reference/r-packages.json").toString());
for (const [name, expected] of Object.entries(reference))
  test(name, () => {
    const [, model, scenario] = name.split(" | ");
    if (scenario === "malmquist") {
      assertMalmquist(model.endsWith("IN") ? "IN" : "OUT", expected);
      return;
    }
    const [technology, distance, orientation] = model.split(" ") as [ReturnsToScale | "FDH", Distance, Orientation];
    const { data = example, weights, ...choices } = scenarios[scenario];
    const structure = technology === "FDH"
      ? { structure: "nonconvex" as const }
      : { returnsToScale: technology };
    const results = evaluate({ ...structure, distance, orientation, ...choices }, { data, weights });

    assert.equal(expected.length, results.length);
    results.forEach((result, o) => {
      const wanted = expected[o];
      if (wanted === null) {
        // Infeasible. Benchmarking also gives no FDH score for DMUs with a zero input.
        const zeroInput = technology === "FDH" && orientation === "IN" && example.x[o].includes(0);
        assert.ok(zeroInput || result.score === Infinity, `${example.dmuNames[o]}: ${result.score} instead of big`);
        return;
      }
      const actual = scenario === "slack sum" ? slackSum(result) : result.score;
      assert.ok(Math.abs(actual - wanted) <= 1e-6 * Math.max(1, Math.abs(wanted)),
        `${example.dmuNames[o]}: ${actual} instead of ${wanted}`);
    });
  });
