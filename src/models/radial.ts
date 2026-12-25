import { Model } from "../lp/model.ts";
import { improvement, positionByImprovement, type DeaModel } from "./problem.ts";
import { addTechnology, slackSum } from "./technology.ts";

// Radial distance (Debreu-Farrell): all discretionary factors change by the same proportion.
//
//   IN     min { θ | (θ X_o, Y_o) ∈ T }
//   OUT    max { φ | (X_o, φ Y_o) ∈ T }
//   NON    max { θ | ((1 − θ) X_o, (1 + θ) Y_o) ∈ T }
//
// Non-discretionary factors keep their values. A second step maximizes the remaining slacks.

export const radialInput: DeaModel = {
  distance: "RAD",
  orientation: "IN",
  position: ({ score }) => positionByImprovement(improvement(score, "IN")),

  build(problem) {
    const { o, x, y, discretionaryInputs } = problem;
    const m = new Model();
    const theta = m.free("θ");
    const slacks = addTechnology(m, problem, {
      X: i => (discretionaryInputs.includes(i) ? theta.times(x[o][i]) : x[o][i]),
      Y: r => y[o][r],
    });
    m.minimize(theta);
    m.thenMaximize(slackSum(problem, slacks));
    return m;
  },
};

export const radialOutput: DeaModel = {
  distance: "RAD",
  orientation: "OUT",
  position: ({ score }) => positionByImprovement(improvement(score, "OUT")),

  build(problem) {
    const { o, x, y, discretionaryOutputs } = problem;
    const m = new Model();
    const phi = m.free("φ");
    const slacks = addTechnology(m, problem, {
      X: i => x[o][i],
      Y: r => (discretionaryOutputs.includes(r) ? phi.times(y[o][r]) : y[o][r]),
    });
    m.maximize(phi);
    m.thenMaximize(slackSum(problem, slacks));
    return m;
  },
};

export const radialNonOriented: DeaModel = {
  distance: "RAD",
  orientation: "NON",
  position: ({ score }) => positionByImprovement(improvement(score, "NON")),

  build(problem) {
    const { o, x, y, discretionaryInputs, discretionaryOutputs } = problem;
    const m = new Model();
    const theta = m.free("θ");
    const slacks = addTechnology(m, problem, {
      X: i => (discretionaryInputs.includes(i) ? theta.times(-x[o][i]).plus(x[o][i]) : x[o][i]),
      Y: r => (discretionaryOutputs.includes(r) ? theta.times(y[o][r]).plus(y[o][r]) : y[o][r]),
    });
    m.maximize(theta);
    m.thenMaximize(slackSum(problem, slacks));
    return m;
  },
};
