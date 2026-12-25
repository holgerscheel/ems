import { Model, sum } from "../lp/model.ts";
import type { Orientation } from "../dea/types.ts";
import { improvement, positionByImprovement, scoreFor, type DeaModel, type DeaProblem } from "./problem.ts";
import { addTechnology, slackSum } from "./technology.ts";

// maxAverage distance (Färe-Lovell, Russell): the largest average of relative improvements.
// Every input i and output r has its own factor.
//
//   IN     min { average θ_i | (θ ⊙ X_o, Y_o) ∈ T, θ ≤ 1 }
//   OUT    max { average φ_r | (X_o, φ ⊙ Y_o) ∈ T, φ ≥ 1 }
//   NON    max { average of θ_i and φ_r | ((1 − θ) ⊙ X_o, (1 + φ) ⊙ Y_o) ∈ T, θ, φ ≥ 0 }
//
// All three are written with the improvements α_i, β_r ≥ 0:
//   θ_i = 1 − α_i and φ_r = 1 + β_r if oriented, θ_i = α_i and φ_r = β_r if not.
// The average runs over the measured factors: discretionary and with a positive value.
// A second step maximizes the slacks that the factors do not cover.

/** Inputs and outputs that have a factor in the average measures. */
export function measuredFactors(problem: DeaProblem, orientation: Orientation) {
  const { o, x, y, discretionaryInputs, discretionaryOutputs } = problem;
  return {
    inputs: orientation === "OUT" ? [] : discretionaryInputs.filter(i => x[o][i] > 0),
    outputs: orientation === "IN" ? [] : discretionaryOutputs.filter(r => y[o][r] > 0),
  };
}

const maxAverage = (orientation: Orientation): DeaModel => ({
  distance: "MAXAVG",
  orientation,
  position: ({ score }) => positionByImprovement(improvement(score, orientation)),

  build(problem) {
    const { o, x, y } = problem;
    const measured = measuredFactors(problem, orientation);
    const m = new Model();
    const alpha = m.nonNegative("α", measured.inputs);
    const beta = m.nonNegative("β", measured.outputs);
    const slacks = addTechnology(m, problem, {
      X: i => (measured.inputs.includes(i) ? alpha[i].times(-x[o][i]).plus(x[o][i]) : x[o][i]),
      Y: r => (measured.outputs.includes(r) ? beta[r].times(y[o][r]).plus(y[o][r]) : y[o][r]),
    });
    const count = measured.inputs.length + measured.outputs.length;
    m.maximize(sum(measured.inputs, i => alpha[i]).plus(sum(measured.outputs, r => beta[r])).times(1 / Math.max(1, count)));
    m.thenMaximize(slackSum(problem, slacks));
    return m;
  },

  evaluate(problem, solve) {
    const measured = measuredFactors(problem, orientation);
    if (measured.inputs.length + measured.outputs.length === 0) return { outcome: "unbounded" }; // nothing to measure
    const solution = solve(this.build);
    if (solution.outcome !== "optimal") return solution;
    const factors = (name: string) =>
      new Map([...solution.values(name)].map(([index, gain]) => [index, factorFor(gain, name === "α", orientation)]));
    return {
      score: scoreFor(solution.score, orientation),
      solution,
      factors: { inputs: factors("α"), outputs: factors("β") },
    };
  },
});

/** θ_i or φ_r for a relative improvement of an input or output. */
export function factorFor(gain: number, isInput: boolean, orientation: Orientation): number {
  if (orientation === "NON") return gain;
  return isInput ? 1 - gain : 1 + gain;
}

export const maxAverageInput = maxAverage("IN");
export const maxAverageOutput = maxAverage("OUT");
export const maxAverageNonOriented = maxAverage("NON");
