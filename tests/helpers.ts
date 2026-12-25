import { readFileSync } from "node:fs";
import loadHighs from "highs";
import { readCells } from "../src/data/readFile.ts";
import { parseData, parseWeights } from "../src/data/tables.ts";
import { createEvaluator } from "../src/dea/evaluator.ts";
import { planJobs } from "../src/dea/jobs.ts";
import type { Dataset, DmuResult, Factor, Job, ModelSpec, WeightsRestrictions } from "../src/dea/types.ts";

export const file = (path: string) => readFileSync(new URL(path, import.meta.url));

/** The example that comes with the program: 48 DMUs */
const exampleSheet = (name: "Data" | "Weights") => readCells(file("../examples/example.xlsx"), "example.xlsx", name)!;
export const example = parseData(exampleSheet("Data"), "example.xlsx");
export const exampleWeights = parseWeights(exampleSheet("Weights"), "example.xlsx", example);

/** The same, but the input "clients" of F5, F18 and F33 is 0. The files in reference/ belong to these data. */
export const exampleWithZeros: Dataset = {
  ...example, x: example.x.map((row, o) => ([4, 17, 32].includes(o) ? [row[0], row[1], 0] : row)),
};

/** The same with negative outputs, whose mean is negative too, and two negative inputs */
export const exampleWithNegatives: Dataset = {
  ...exampleWithZeros,
  x: exampleWithZeros.x.map((row, o) => ([2, 9].includes(o) ? [row[0], -row[1], row[2]] : row)),
  y: exampleWithZeros.y.map(([revenue, satisfaction]) => [revenue, satisfaction - 120]),
};

export const radialInputCRS: ModelSpec = {
  structure: "convex", returnsToScale: "CRS", distance: "RAD", orientation: "IN",
  superefficiency: false, restrictWeights: false,
};

export const highs = await loadHighs();

export interface Scenario {
  data?: Dataset;
  weights?: WeightsRestrictions | null;
  technology?: number[];
  evaluation?: number[];
}

/** Results of all DMUs, or of those in `evaluation`. The solver must not fail for any of them. */
export function evaluate(spec: Partial<ModelSpec>, scenario: Scenario = {}): DmuResult[] {
  const { data = example, weights = null } = scenario;
  const all = data.dmuNames.map((_, j) => j);
  const { technology = all, evaluation = all } = scenario;
  const evaluator = createEvaluator(highs, { ...radialInputCRS, ...spec }, data, weights, { label: "", evaluation, technology });
  return evaluation.map(o => {
    const result = evaluator.evaluate(o);
    if (result.status === "solver failed") throw new Error(`The solver failed for ${data.dmuNames[o]}.`);
    return result;
  });
}

/**
 * Malmquist index of each DMU between consecutive periods, and the scores it is made of.
 * It combines the runs as the sheet Malmquist of example.xlsx does: window analysis with width 1
 * for the scores within a period, and Malmquist runs across periods in both directions.
 */
export function malmquist(data: Dataset, periods: number, orientation: "IN" | "OUT") {
  const count = data.dmuNames.length;
  // Distance functions: the score for the input orientation, its inverse for the output orientation
  const distances = ({ evaluation, technology }: Job) => evaluate({ orientation }, { data, evaluation, technology })
    .map(({ score }) => (orientation === "IN" ? score : 1 / score));
  const within = planJobs({ mode: "window", periods, width: 1 }, count).map(distances);
  const forward = planJobs({ mode: "malmquist", periods }, count);
  return forward.map((job, t) => {
    const oldOnNew = distances(job);
    const newOnOld = distances({ ...job, evaluation: job.technology, technology: job.evaluation });
    const index = oldOnNew.map((d, k) => Math.sqrt((newOnOld[k] / within[t][k]) * (within[t + 1][k] / d)));
    return { oldOnNew, newOnOld, index };
  });
}

/** Copy of a dataset in which the named columns are non-discretionary. */
export function withFixed(data: Dataset, ...names: string[]): Dataset {
  const fix = (factor: Factor) => ({ ...factor, discretionary: !names.some(name => factor.name.startsWith(name)) });
  return { ...data, inputs: data.inputs.map(fix), outputs: data.outputs.map(fix) };
}

/** Generated data that is the same in every run. */
export function randomDataset(n: number, inputs: number, outputs: number): Dataset {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const row = (length: number, scale: number) => Array.from({ length }, () => scale * (0.1 + random()));
  const sizes = Array.from({ length: n }, () => 1 + 9 * random());
  const factors = (count: number, mark: string) =>
    Array.from({ length: count }, (_, k) => ({ name: `${k} {${mark}}`, discretionary: true }));
  return {
    name: "random",
    dmuNames: sizes.map((_, j) => `D${j}`),
    inputs: factors(inputs, "I"),
    outputs: factors(outputs, "O"),
    x: sizes.map(size => row(inputs, size)),
    y: sizes.map(size => row(outputs, size ** 0.8)),
  };
}

/** A dataset from rows of numbers, inputs first. */
export function dataset(inputs: number, rows: number[][]): Dataset {
  return {
    name: "small",
    dmuNames: rows.map((_, j) => String.fromCharCode(65 + j)),
    inputs: rows[0].slice(0, inputs).map((_, i) => ({ name: `x${i} {I}`, discretionary: true })),
    outputs: rows[0].slice(inputs).map((_, r) => ({ name: `y${r} {O}`, discretionary: true })),
    x: rows.map(row => row.slice(0, inputs)),
    y: rows.map(row => row.slice(inputs)),
  };
}
