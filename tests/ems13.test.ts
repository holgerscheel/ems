// Compares results with those saved by the original EMS, which used the solver BPMPD.
import assert from "node:assert/strict";
import { test } from "node:test";
import { read, utils } from "xlsx";
import type { DmuResult, ModelSpec } from "../src/dea/types.ts";
import { dataset, evaluate, example, exampleWeights, file, malmquist } from "./helpers.ts";

const ems13 = { data: example, weights: exampleWeights };

/** One DMU in a saved result. The numbers are rounded. */
interface SavedRow {
  score: number;
  weights: number[];
  /** Intensities by DMU; empty for efficient DMUs */
  benchmarks: Map<number, number>;
  /** Efficient DMUs only: how many inefficient DMUs use it as a benchmark */
  uses: number;
  /** Slacks or factors, as text because percentages mark factors */
  details: string[];
}

const number = (text: string) => text.trim() === "big" ? Infinity : Number(text.replace(",", ".").replace("%", ""));

/** The column Benchmarks: "22 (0,45)  33 (0,28)" for inefficient DMUs, otherwise the number of uses */
function parseBenchmarks(text: string): Pick<SavedRow, "benchmarks" | "uses"> {
  const benchmarks = new Map([...text.matchAll(/(\d+) \((-?\d+[.,]\d+)\)/g)].map(m => [Number(m[1]) - 1, number(m[2])]));
  return { benchmarks, uses: benchmarks.size > 0 ? NaN : Number(text) };
}

/** Reads a saved result with scores in percent: no., DMU, score, weights, benchmarks, slacks or factors. */
function savedResult(name: string, factorCount: number): SavedRow[] {
  return file(`reference/ems13/${name}.txt`).toString("latin1")
    .split(/\r\n|\r|\n/).filter(line => /^\d+\t/.test(line)).map(line => line.split("\t"))
    .map(cells => ({
      score: number(cells[2]) / 100,
      weights: cells.slice(3, 3 + factorCount).map(number),
      ...parseBenchmarks(cells[3 + factorCount]),
      details: cells.slice(4 + factorCount, 4 + 2 * factorCount),
    }));
}

const near = (actual: number, expected: number, tolerance: number, message: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} instead of ${expected}`);

const weightsOf = (result: DmuResult) => [...result.inputWeights, ...result.outputWeights];
const slacksOf = (result: DmuResult) => [...result.inputSlacks, ...result.outputSlacks];

function assertScores(results: DmuResult[], saved: SavedRow[]): void {
  assert.equal(results.length, saved.length);
  results.forEach(({ score }, o) => {
    if (saved[o].score === Infinity) assert.equal(score, Infinity, `score of DMU ${o + 1}`);
    else near(score, saved[o].score, 0.000051, `score of DMU ${o + 1}`);
  });
}

function assertBenchmarks(results: DmuResult[], saved: Pick<SavedRow, "benchmarks" | "uses">[]): void {
  saved.forEach(({ benchmarks, uses }, o) => {
    if (benchmarks.size === 0) {
      const actual = results.filter((r, k) => k !== o && r.status !== "efficient" && r.benchmarks.some(b => b.dmu === o)).length;
      assert.equal(actual, uses, `uses of DMU ${o + 1} as a benchmark`);
      return;
    }
    assert.deepEqual(results[o].benchmarks.map(b => b.dmu), [...benchmarks.keys()], `benchmarks of DMU ${o + 1}`);
    for (const { dmu, lambda } of results[o].benchmarks) near(lambda, benchmarks.get(dmu)!, 0.0051, `intensity for DMU ${o + 1}`);
  });
}

function assertWeights(results: DmuResult[], saved: SavedRow[], isUnique: (o: number) => boolean): void {
  saved.forEach(({ weights }, o) => {
    if (isUnique(o))
      weightsOf(results[o]).forEach((weight, k) => near(weight, weights[k], 0.000051, `weight ${k + 1} of DMU ${o + 1}`));
  });
}

/** EMS shows slacks for inefficient DMUs only. */
function assertSlacks(results: DmuResult[], saved: SavedRow[]): void {
  saved.forEach(({ benchmarks, details }, o) => {
    if (benchmarks.size > 0)
      slacksOf(results[o]).forEach((slack, k) => near(slack, number(details[k]), 0.0051, `slack ${k + 1} of DMU ${o + 1}`));
  });
}

// ---------- Radial ----------

test("CRS RAD OUT with weights restrictions and superefficiency", () => {
  const saved = savedResult("example-CRS-RAD-OUT-weights-superefficiency", 5);
  const results = evaluate({ orientation: "OUT", superefficiency: true, restrictWeights: true }, ems13);
  assertScores(results, saved);
  assertBenchmarks(results, saved);
  assertWeights(results, saved, () => true);
  assertSlacks(results, saved);
});

test("CRS RAD IN with superefficiency: the sheet Results of example.xlsx", () => {
  const rows = utils.sheet_to_json<(string | number)[]>(read(file("../examples/example.xlsx")).Sheets.Results, { header: 1 }).slice(1, 49);
  const results = evaluate({ superefficiency: true }, ems13);
  assertBenchmarks(results, rows.map(row => parseBenchmarks(String(row[8]))));
  results.forEach((result, o) => {
    near(result.score, Number(rows[o][2]), 0.000051, `score of DMU ${o + 1}`);
    weightsOf(result).forEach((weight, k) => near(weight, Number(rows[o][3 + k]), 0.000051, `weight ${k + 1} of DMU ${o + 1}`));
    if (result.status !== "efficient")
      slacksOf(result).forEach((slack, k) => near(slack, Number(rows[o][9 + k]), 0.051, `slack ${k + 1} of DMU ${o + 1}`));
  });
});

test("CRS RAD IN: without superefficiency efficient DMUs have 100%", () => {
  const superefficient = evaluate({ superefficiency: true }, ems13);
  evaluate({}, ems13).forEach(({ score }, o) => near(score, Math.min(1, superefficient[o].score), 1e-9, `DMU ${o + 1}`));
});

test("VRS RAD IN with superefficiency: scores, benchmarks, slacks and weights", () => {
  const saved = savedResult("example-VRS-RAD-IN-superefficiency", 5);
  const results = evaluate({ returnsToScale: "VRS", superefficiency: true }, ems13);
  assertScores(results, saved);
  assertBenchmarks(results, saved);
  assertWeights(results, saved, o => saved[o].score !== Infinity);
  // For a score "big" EMS shows output weights with a huge scale. Their proportions are the same.
  saved.forEach(({ score, weights }, o) => {
    if (score !== Infinity) return;
    const outputWeights = weights.slice(3);
    const value = outputWeights.reduce((total, q, r) => total + q * ems13.data.y[o][r], 0);
    results[o].outputWeights.forEach((q, r) => near(q, outputWeights[r] / value, 1e-8, `weight of output ${r + 1} for DMU ${o + 1}`));
  });
  assertSlacks(results, saved);
});

// ---------- Additive ----------

for (const orientation of ["OUT", "NON"] as const)
  test(`VRS ADD ${orientation}: scores, benchmarks, slacks and weights`, () => {
    const saved = savedResult(`example-VRS-ADD-${orientation}`, 5);
    const results = evaluate({ returnsToScale: "VRS", distance: "ADD", orientation }, ems13);
    // Additive scores are sums of slacks, not percentages.
    results.forEach(({ score }, o) => near(score, saved[o].score * 100, 0.0051, `score of DMU ${o + 1}`));
    assertBenchmarks(results, saved);
    // The weights of efficient DMUs are not unique.
    assertWeights(results, saved, o => results[o].status !== "efficient");
    assertSlacks(results, saved);
  });

// ---------- Average measures ----------

// The original EMS and its handbook differ here. The handbook averages over the inputs for the
// input orientation, and so does this program. The original EMS averages over all inputs and
// outputs, where each output counts as 100%. This turns an average θ of the 3 inputs into
// (3 θ + 2) / 5 and multiplies the weights by 3/5.
const MEASURED = 3 / 5;
const asInOriginalEms = (score: number) => MEASURED * score + (1 - MEASURED);

function assertAverage(distance: "MAXAVG" | "MINAVG", choices: Partial<ModelSpec>, name: string, notUnique: number[] = []): void {
  const saved = savedResult(name, 5);
  const results = evaluate({ distance, ...choices }, ems13);
  assertScores(results.map(r => ({ ...r, score: asInOriginalEms(r.score) })), saved);
  assertBenchmarks(results, saved);

  saved.forEach(({ weights, benchmarks, details }, o) => {
    if (benchmarks.size === 0) return; // efficient: weights are not unique, nothing else is shown
    const scale = distance === "MAXAVG" ? MEASURED : 1;
    weightsOf(results[o]).forEach((weight, k) => near(weight * scale, weights[k], 0.000051, `weight ${k + 1} of DMU ${o + 1}`));

    const factors = details.map(text => (text.includes("%") ? number(text) / 100 : NaN));
    const measured = factors.filter(f => !Number.isNaN(f));
    if (notUnique.includes(o + 1)) {
      const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
      near(total(results[o].inputFactors), total(measured), 0.00016, `sum of the factors of DMU ${o + 1}`);
      return;
    }
    // EMS shows factors with a percent sign and slacks for all others.
    details.forEach((text, k) => {
      if (Number.isNaN(factors[k])) near(slacksOf(results[o])[k], number(text), 0.0051, `slack ${k + 1} of DMU ${o + 1}`);
      else near(results[o].inputFactors[k], factors[k], 0.000051, `factor ${k + 1} of DMU ${o + 1}`);
    });
  });
}

test("CRS MAXAVG IN: scores, benchmarks, weights, factors and slacks", () =>
  assertAverage("MAXAVG", {}, "example-CRS-MAXAVG-IN"));

// DMU 9 has several optimal solutions with the same average.
test("CRS MAXAVG IN with weights restrictions: scores, benchmarks, weights, factors and slacks", () =>
  assertAverage("MAXAVG", { restrictWeights: true }, "example-CRS-MAXAVG-IN-weights", [9]));

test("CRS MINAVG IN: scores, benchmarks, weights, factors and slacks", () =>
  assertAverage("MINAVG", {}, "example-CRS-MINAVG-IN"));

// ---------- Malmquist ----------

// In the original sheet the first two DMUs of period 0 had 100% on the technology of period 1.
// They lie outside this technology, so their scores were corrected to 48.56% and 99.69%.
test("Malmquist: the sheet Malmquist of example.xlsx", () => {
  const sheet = read(file("../examples/example.xlsx")).Sheets.Malmquist;
  const column = (name: string, firstRow: number) => [0, 1, 2].map(k => Number(sheet[`${name}${firstRow + k}`].v));
  const assertClose = (actual: number[], expected: number[]) =>
    actual.forEach((value, k) => near(value, expected[k], 0.000051, `DMU ${k + 1}`));

  // Rows 5 to 10 hold the data: DMUs 1 to 3 in period 0, then in period 1.
  const x = [...column("B", 5), ...column("B", 8)];
  const y = [...column("C", 5), ...column("C", 8)];
  const [{ oldOnNew, newOnOld, index }] = malmquist(dataset(1, x.map((value, j) => [value, y[j]])), 2, "OUT");
  // The sheet lists scores, which are the inverse of the distances.
  assertClose(oldOnNew.map(d => 1 / d), column("C", 15));
  assertClose(newOnOld.map(d => 1 / d), column("C", 24));
  assertClose(index, column("C", 50));
});
