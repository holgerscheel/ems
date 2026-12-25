import { Model } from "../lp/model.ts";
import type { Solution } from "../lp/solve.ts";
import type { Orientation } from "../dea/types.ts";
import { factorFor, measuredFactors } from "./maxAverage.ts";
import { improvement, positionByImprovement, scoreFor, type DeaModel, type DeaProblem } from "./problem.ts";
import { addTechnology, slackSum } from "./technology.ts";

// minAverage distance: the smallest average of relative improvements that makes the DMU weakly
// efficient, i.e. moves it to the boundary ∂T.
//
//   IN     max { average θ_i | (θ ⊙ X_o, Y_o) ∈ ∂T, θ ≤ 1 }
//   OUT    min { average φ_r | (X_o, φ ⊙ Y_o) ∈ ∂T, φ ≥ 1 }
//   NON    min { average of θ_i and φ_r | ((1 − θ) ⊙ X_o, (1 + φ) ⊙ Y_o) ∈ ∂T, θ, φ ≥ 0 }
//
// ∂T is not convex, but the minimum can be found with a few LPs. Every boundary point lies on a
// supporting hyperplane, and the cheapest way to reach a hyperplane is to improve one factor
// only. So one LP per factor finds how far this factor alone can improve:
//
//   δ_i = max { δ | (X_o with input i times (1 − δ), Y_o) ∈ T },    δ_r likewise for output r
//
// The smallest δ divided by the number of measured factors is the average improvement. If any
// δ is 0, whether measured or not, the DMU is on the boundary already.
// The average and the boundary consider discretionary factors with a positive value.

interface SingleFactor {
  isInput: boolean;
  index: number;
}

function build(problem: DeaProblem, factor: SingleFactor): Model {
  const { o, x, y } = problem;
  const m = new Model();
  const delta = m.nonNegative("δ", [0])[0];
  const slacks = addTechnology(m, problem, {
    X: i => (factor.isInput && i === factor.index ? delta.times(-x[o][i]).plus(x[o][i]) : x[o][i]),
    Y: r => (!factor.isInput && r === factor.index ? delta.times(y[o][r]).plus(y[o][r]) : y[o][r]),
  });
  m.maximize(delta);
  m.thenMaximize(slackSum(problem, slacks));
  return m;
}

const minAverage = (orientation: Orientation): DeaModel => ({
  distance: "MINAVG",
  orientation,
  position: ({ score }) => positionByImprovement(improvement(score, orientation)),

  build: problem => build(problem, { isInput: true, index: 0 }),

  evaluate(problem, solve) {
    const all = measuredFactors(problem, "NON");
    const measured = measuredFactors(problem, orientation);
    const count = measured.inputs.length + measured.outputs.length;
    if (count === 0) return { outcome: "unbounded" }; // nothing to measure

    let best: { factor: SingleFactor; solution: Solution; delta: number } | null = null;
    const candidates: SingleFactor[] = [
      ...all.inputs.map(index => ({ isInput: true, index })),
      ...all.outputs.map(index => ({ isInput: false, index })),
    ];
    for (const factor of candidates) {
      const solution = solve(p => build(p, factor));
      if (solution.outcome === "unbounded") continue; // no hyperplane can be reached this way
      if (solution.outcome !== "optimal") return solution;
      const delta = solution.score;
      const onBoundary = positionByImprovement(delta) === "frontier";
      const isMeasured = (factor.isInput ? measured.inputs : measured.outputs).includes(factor.index);
      if (onBoundary || (isMeasured && (!best || delta < best.delta)))
        best = { factor, solution, delta: onBoundary ? 0 : delta };
      if (onBoundary) break;
    }
    if (!best) return { outcome: "unbounded" };

    const { factor, solution, delta } = best;
    const factors = (indices: number[], isInput: boolean) =>
      new Map(indices.map(index =>
        [index, factorFor(isInput === factor.isInput && index === factor.index ? delta : 0, isInput, orientation)]));
    return {
      score: scoreFor(delta / count, orientation),
      solution,
      factors: { inputs: factors(measured.inputs, true), outputs: factors(measured.outputs, false) },
    };
  },
});

export const minAverageInput = minAverage("IN");
export const minAverageOutput = minAverage("OUT");
export const minAverageNonOriented = minAverage("NON");
