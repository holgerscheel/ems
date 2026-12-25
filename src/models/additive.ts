import { Model, sum } from "../lp/model.ts";
import type { DeaModel } from "./problem.ts";
import { addTechnology } from "./technology.ts";

// Additive distance: the largest sum of absolute improvements, in the units of the data file.
//
//   IN     max { Σ s⁻ | (X_o − s⁻, Y_o) ∈ T },           then max Σ s⁺
//   OUT    max { Σ s⁺ | (X_o, Y_o + s⁺) ∈ T },           then max Σ s⁻
//   NON    max { Σ s⁻ + Σ s⁺ | (X_o − s⁻, Y_o + s⁺) ∈ T }
//
// Only discretionary factors count in the sums. The factor unitX or unitY turns a slack
// into the units of the data file.

export const additiveInput: DeaModel = {
  distance: "ADD",
  orientation: "IN",
  position: ({ inputSlacks }, { discretionaryInputs }) =>
    (anyPositive(inputSlacks, discretionaryInputs) ? "inside" : "frontier"),

  build(problem) {
    const { o, x, y, unitX, discretionaryInputs, discretionaryOutputs } = problem;
    const m = new Model();
    const { slackIn, slackOut } = addTechnology(m, problem, { X: i => x[o][i], Y: r => y[o][r] });
    m.maximize(sum(discretionaryInputs, i => slackIn[i].times(unitX[i])));
    m.thenMaximize(sum(discretionaryOutputs, r => slackOut[r]));
    return m;
  },
};

export const additiveOutput: DeaModel = {
  distance: "ADD",
  orientation: "OUT",
  position: ({ outputSlacks }, { discretionaryOutputs }) =>
    (anyPositive(outputSlacks, discretionaryOutputs) ? "inside" : "frontier"),

  build(problem) {
    const { o, x, y, unitY, discretionaryInputs, discretionaryOutputs } = problem;
    const m = new Model();
    const { slackIn, slackOut } = addTechnology(m, problem, { X: i => x[o][i], Y: r => y[o][r] });
    m.maximize(sum(discretionaryOutputs, r => slackOut[r].times(unitY[r])));
    m.thenMaximize(sum(discretionaryInputs, i => slackIn[i]));
    return m;
  },
};

export const additiveNonOriented: DeaModel = {
  distance: "ADD",
  orientation: "NON",
  position: ({ inputSlacks, outputSlacks }, { discretionaryInputs, discretionaryOutputs }) =>
    (anyPositive(inputSlacks, discretionaryInputs) || anyPositive(outputSlacks, discretionaryOutputs) ? "inside" : "frontier"),

  build(problem) {
    const { o, x, y, unitX, unitY, discretionaryInputs, discretionaryOutputs } = problem;
    const m = new Model();
    const { slackIn, slackOut } = addTechnology(m, problem, { X: i => x[o][i], Y: r => y[o][r] });
    m.maximize(
      sum(discretionaryInputs, i => slackIn[i].times(unitX[i]))
        .plus(sum(discretionaryOutputs, r => slackOut[r].times(unitY[r]))));
    return m;
  },
};

const anyPositive = (slacks: readonly number[], indices: readonly number[]) => indices.some(k => slacks[k] > 0);
