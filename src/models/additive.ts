import { Model, sum } from "../lp/model.ts";
import type { Orientation } from "../dea/types.ts";
import type { DeaModel, DeaProblem, ScoredSlacks } from "./problem.ts";
import { addTechnology } from "./technology.ts";

// Additive distance: the largest sum of absolute improvements, in the units of the data file.
//
//   IN     max { Σ s⁻ | (X_o − s⁻, Y_o) ∈ T },           then max Σ s⁺
//   OUT    max { Σ s⁺ | (X_o, Y_o + s⁺) ∈ T },           then max Σ s⁻
//   NON    max { Σ s⁻ + Σ s⁺ | (X_o − s⁻, Y_o + s⁺) ∈ T }
//
// Only discretionary factors count in the sums. The factor unitX or unitY turns a slack
// into the units of the data file. The first objective is divided by the largest of these
// factors (`unit`), because the solver fails if its coefficients are very large or very small.

export const additiveInput: DeaModel = {
  distance: "ADD",
  orientation: "IN",
  scoredSlacks: problem => scoredSlacks(problem, "IN"),
  position: ({ inputSlacks }, { discretionaryInputs }) =>
    (anyPositive(inputSlacks, discretionaryInputs) ? "inside" : "frontier"),

  build(problem) {
    const { o, x, y, unitX, discretionaryInputs, discretionaryOutputs } = problem;
    const { unit } = scoredSlacks(problem, "IN");
    const m = new Model();
    const { slackIn, slackOut } = addTechnology(m, problem, { X: i => x[o][i], Y: r => y[o][r] });
    m.maximize(sum(discretionaryInputs, i => slackIn[i].times(unitX[i] / unit)));
    m.thenMaximize(sum(discretionaryOutputs, r => slackOut[r]));
    return m;
  },
};

export const additiveOutput: DeaModel = {
  distance: "ADD",
  orientation: "OUT",
  scoredSlacks: problem => scoredSlacks(problem, "OUT"),
  position: ({ outputSlacks }, { discretionaryOutputs }) =>
    (anyPositive(outputSlacks, discretionaryOutputs) ? "inside" : "frontier"),

  build(problem) {
    const { o, x, y, unitY, discretionaryInputs, discretionaryOutputs } = problem;
    const { unit } = scoredSlacks(problem, "OUT");
    const m = new Model();
    const { slackIn, slackOut } = addTechnology(m, problem, { X: i => x[o][i], Y: r => y[o][r] });
    m.maximize(sum(discretionaryOutputs, r => slackOut[r].times(unitY[r] / unit)));
    m.thenMaximize(sum(discretionaryInputs, i => slackIn[i]));
    return m;
  },
};

export const additiveNonOriented: DeaModel = {
  distance: "ADD",
  orientation: "NON",
  scoredSlacks: problem => scoredSlacks(problem, "NON"),
  position: ({ inputSlacks, outputSlacks }, { discretionaryInputs, discretionaryOutputs }) =>
    (anyPositive(inputSlacks, discretionaryInputs) || anyPositive(outputSlacks, discretionaryOutputs) ? "inside" : "frontier"),

  build(problem) {
    const { o, x, y, unitX, unitY, discretionaryInputs, discretionaryOutputs } = problem;
    const { unit } = scoredSlacks(problem, "NON");
    const m = new Model();
    const { slackIn, slackOut } = addTechnology(m, problem, { X: i => x[o][i], Y: r => y[o][r] });
    m.maximize(
      sum(discretionaryInputs, i => slackIn[i].times(unitX[i] / unit))
        .plus(sum(discretionaryOutputs, r => slackOut[r].times(unitY[r] / unit))));
    return m;
  },
};

/** The slacks in the first objective, and the unit it is measured in. */
function scoredSlacks(problem: DeaProblem, orientation: Orientation): ScoredSlacks {
  const inputs = orientation === "OUT" ? [] : problem.discretionaryInputs;
  const outputs = orientation === "IN" ? [] : problem.discretionaryOutputs;
  const units = [...inputs.map(i => problem.unitX[i]), ...outputs.map(r => problem.unitY[r])];
  return { inputs, outputs, unit: units.length > 0 ? Math.max(...units) : 1 };
}

const anyPositive = (slacks: readonly number[], indices: readonly number[]) => indices.some(k => slacks[k] > 0);
