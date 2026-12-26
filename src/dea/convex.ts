// Evaluates single DMUs against the convex technology.
import type { Highs } from "highs";
import type { Diagnosis } from "../lp/diagnosis.ts";
import { columnTable, solveWithGrowingReferenceSet, type ColumnTable, type Infeasible, type Solution } from "../lp/solve.ts";
import { findModel } from "../models/index.ts";
import { measuredFactors, type DeaModel, type DeaProblem } from "../models/problem.ts";
import type { Dataset, DmuResult, Job, Measurement, ModelSpec, Status, WeightsRestrictions } from "./types.ts";

/** From this size on, a slack (relative to the column mean) or a λ counts as positive. */
const POSITIVE = 1e-6;

const range = (n: number) => Array.from({ length: n }, (_, k) => k);

/** Mean of the absolute values of a column, or 1 if the column contains only zeros. */
export const columnMean = (rows: number[][], c: number) =>
  rows.reduce((total, row) => total + Math.abs(row[c]), 0) / rows.length || 1;

export class ConvexEvaluator {
  private readonly highs: Highs;
  private readonly model: DeaModel;
  private readonly superefficiency: boolean;
  private readonly problem: DeaProblem;
  private readonly startSet: number[];
  private readonly columns: ColumnTable;

  /** `startSet` is the first reference set. Tests use all DMUs to check the default. */
  constructor(
    highs: Highs, spec: ModelSpec, data: Dataset, restrictions: WeightsRestrictions | null, job: Job, startSet?: number[],
  ) {
    this.highs = highs;
    this.model = findModel(spec);
    this.superefficiency = spec.superefficiency;
    this.problem = scaledProblem(data, spec, spec.restrictWeights ? restrictions : null, job.technology);
    this.startSet = startSet ?? extremeDmus(this.problem);
    this.columns = columnTable(this.model.build(this.problem));
  }

  evaluate(o: number, diagnosis?: Diagnosis): DmuResult {
    const problem = { ...this.problem, o };
    const scored = this.model.scoredSlacks?.(problem);
    if (!scored) {
      const measured = measuredFactors(problem, this.model.orientation);
      if (measured.inputs.length + measured.outputs.length === 0) return noScore(problem, "undefined");
    }

    const solve = (build: DeaModel["build"]) =>
      solveWithGrowingReferenceSet(
        this.highs,
        dmus => build({ ...problem, dmus }),
        this.columns,
        this.problem.dmus.includes(o) ? [...new Set([o, ...this.startSet])] : this.startSet,
        this.superefficiency ? o : null,
        diagnosis,
      );

    let evaluated;
    if (this.model.evaluate) evaluated = this.model.evaluate(problem, solve);
    else {
      const solution = solve(this.model.build);
      evaluated = solution.outcome === "optimal" ? { score: solution.score, solution, factors: undefined } : solution;
    }
    if ("outcome" in evaluated)
      switch (evaluated.outcome) {
        case "infeasible": return bigScore(problem, evaluated);
        case "unbounded": return noScore(problem, "undefined");
        case "failed": return noScore(problem, "solver failed");
      }

    const { score, solution, factors } = evaluated;
    const { inputs, outputs, discretionaryInputs, discretionaryOutputs, unitX, unitY } = problem;
    const unbounded = solution.secondObjectiveUnbounded;
    // Without a second optimum, only the slacks that make up the score are known.
    const slack = (value: number, isScored = false) => (unbounded && !isScored ? NaN : value > POSITIVE ? value : 0);
    const unit = scored?.unit ?? 1;
    const measurement: Measurement = {
      score: score * unit,
      inputSlacks: inputs.map(i => slack(solution.values("s⁻").get(i)!, scored?.inputs.includes(i)) * unitX[i]),
      outputSlacks: outputs.map(r => slack(solution.values("s⁺").get(r)!, scored?.outputs.includes(r)) * unitY[r]),
      inputFactors: factors ? inputs.map(i => factors.inputs.get(i) ?? NaN) : [],
      outputFactors: factors ? outputs.map(r => factors.outputs.get(r) ?? NaN) : [],
    };
    // Slacks in non-discretionary factors are beyond the control of the DMU and do not count.
    const hasSlack = unbounded
      || discretionaryInputs.some(i => measurement.inputSlacks[i] > 0)
      || discretionaryOutputs.some(r => measurement.outputSlacks[r] > 0);
    const position = this.model.position(measurement, problem);

    return {
      ...measurement,
      status: position === "inside" ? "inefficient" : position === "frontier" && hasSlack ? "weakly efficient" : "efficient",
      benchmarks: [...solution.values("λ")]
        .filter(([, lambda]) => lambda > POSITIVE)
        .map(([dmu, lambda]) => ({ dmu, lambda }))
        .sort((a, b) => a.dmu - b.dmu),
      ...weights(problem, solution.prices, unit),
    };
  }
}

/** Weights in the units of the data file. `unit` is the one of the first objective. */
function weights({ inputs, outputs, unitX, unitY }: DeaProblem, prices: Solution["prices"], unit = 1) {
  // More input costs, more output pays: so input rows have prices <= 0, output rows >= 0.
  return {
    inputWeights: inputs.map(i => Math.max(0, -prices("p").get(i)!) * unit / unitX[i]),
    outputWeights: outputs.map(r => Math.max(0, prices("q").get(r)!) * unit / unitY[r]),
  };
}

/**
 * Infeasible means that the DMU lies beyond the technology in every way: its score is "big".
 * The weights that prove it put the DMU ahead of all others: q y_o − p x_o > q y_j − p x_j.
 * They are scaled so that q y_o = 1, or p x_o = 1 if the DMU has no weighted output.
 */
function bigScore(problem: DeaProblem, { prices }: Infeasible): DmuResult {
  const { o, x, y, inputs, outputs, unitX, unitY } = problem;
  const { inputWeights, outputWeights } = weights(problem, prices);
  const inputValue = inputs.reduce((total, i) => total + inputWeights[i] * x[o][i] * unitX[i], 0);
  const outputValue = outputs.reduce((total, r) => total + outputWeights[r] * y[o][r] * unitY[r], 0);
  const scale = [outputValue, inputValue].find(value => value > POSITIVE) ?? 1;
  return {
    ...noScore(problem, "efficient"),
    score: Infinity,
    inputWeights: inputWeights.map(p => p / scale),
    outputWeights: outputWeights.map(q => q / scale),
  };
}

function noScore({ inputs, outputs }: DeaProblem, status: Status): DmuResult {
  const nan = (indices: readonly number[]) => indices.map(() => NaN);
  return {
    status,
    score: NaN,
    benchmarks: [],
    inputSlacks: nan(inputs), outputSlacks: nan(outputs),
    inputFactors: nan(inputs), outputFactors: nan(outputs),
    inputWeights: nan(inputs), outputWeights: nan(outputs),
  };
}

/**
 * The problem with all data divided by the column means. This helps the solver and makes the
 * second step of the models independent of the units of measurement.
 */
function scaledProblem(
  data: Dataset, spec: ModelSpec, restrictions: WeightsRestrictions | null, technology: number[],
): DeaProblem {
  const inputs = range(data.inputs.length);
  const outputs = range(data.outputs.length);
  const unitX = inputs.map(i => columnMean(data.x, i));
  const unitY = outputs.map(r => columnMean(data.y, r));

  // The restrictions apply to weights in the units of the data file and are converted.
  const rows = (restrictions?.rowNames ?? []).map((_, k) => {
    const wp = inputs.map(i => restrictions!.wp[k][i] / unitX[i]);
    const wq = outputs.map(r => restrictions!.wq[k][r] / unitY[r]);
    const largest = Math.max(...[...wp, ...wq].map(Math.abs)) || 1;
    return { wp: wp.map(w => w / largest), wq: wq.map(w => w / largest) };
  });

  return {
    o: technology[0],
    dmus: technology,
    inputs,
    outputs,
    discretionaryInputs: inputs.filter(i => data.inputs[i].discretionary),
    discretionaryOutputs: outputs.filter(r => data.outputs[r].discretionary),
    x: data.x.map(row => row.map((value, i) => value / unitX[i])),
    y: data.y.map(row => row.map((value, r) => value / unitY[r])),
    unitX,
    unitY,
    returnsToScale: spec.returnsToScale,
    restrictions: range(rows.length),
    wp: rows.map(row => row.wp),
    wq: rows.map(row => row.wq),
  };
}

/**
 * First members of the reference set: for each input the DMU that uses least, for each output
 * the one that produces most, for each pair the most productive one. This depends on the data
 * only, so every DMU gets the same result whatever the order of computation.
 */
function extremeDmus({ inputs, outputs, dmus, x, y }: DeaProblem): number[] {
  const best = (value: (j: number) => number) => dmus.reduce((a, b) => (value(b) > value(a) ? b : a));
  return [...new Set([
    ...inputs.map(i => best(j => -x[j][i])),
    ...outputs.map(r => best(j => y[j][r])),
    ...inputs.flatMap(i => outputs.map(r => best(j => (x[j][i] > 0 ? y[j][r] / x[j][i] : 0)))),
  ])];
}
