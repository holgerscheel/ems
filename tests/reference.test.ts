// Compares scores with reference/scores.json from make_reference.py, which shares no code with
// this program and solves the multiplier form.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Distance, ModelSpec, Orientation, ReturnsToScale } from "../src/dea/types.ts";
import { evaluate, exampleWeights, exampleWithNegatives, exampleWithZeros as example, file, withFixed, type Scenario } from "./helpers.ts";

type Expected = number | "big" | null;

function assertScores(spec: Partial<ModelSpec>, scenario: Scenario, expected: Expected[]): void {
  const results = evaluate(spec, scenario);
  assert.equal(results.length, expected.length);
  results.forEach(({ score }, o) => {
    const wanted = expected[o];
    const same = wanted === "big" ? score === Infinity
      : wanted === null ? Number.isNaN(score)
      : Math.abs(score - wanted) <= 1e-6 * Math.max(1, Math.abs(wanted));
    assert.ok(same, `${example.dmuNames[o]}: ${score} instead of ${wanted}`);
  });
}

const scenarios: Record<string, Scenario & Partial<ModelSpec>> = {
  plain: {},
  weights: { weights: exampleWeights, restrictWeights: true },
  nondiscretionary: { data: withFixed(example, "clients", "satisfaction") },
  technology: { technology: Array.from({ length: 30 }, (_, j) => j) },
  superefficiency: { superefficiency: true },
  negative: { data: exampleWithNegatives },
};

const reference: Record<string, Record<string, Expected[]>> = JSON.parse(file("reference/scores.json").toString());
for (const [name, models] of Object.entries(reference)) {
  const [technology, scenario] = name.split(" ");
  for (const [model, expected] of Object.entries(models))
    test(`${technology} ${model}, ${scenario}: scores as in the multiplier form`, () => {
      const [distance, orientation] = model.split(" ") as [Distance, Orientation];
      const { data = example, weights, technology: dmus, ...choices } = scenarios[scenario];
      const structure = technology === "FDH"
        ? { structure: "nonconvex" as const }
        : { returnsToScale: technology as ReturnsToScale };
      assertScores({ ...structure, distance, orientation, ...choices }, { data, weights, technology: dmus }, expected);
    });
}
