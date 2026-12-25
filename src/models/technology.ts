import { Expr, sum, type Model, type Variables } from "../lp/model.ts";
import type { DeaProblem } from "./problem.ts";

// The convex technology T in envelopment form, shared by all models:
//
//   (X, Y) ∈ T  if and only if
//     Σ_j λ_j x_ji + Σ_k μ_k wp_ki + s⁻_i = X_i    for all inputs i     (shadow price p_i)
//     Σ_j λ_j y_jr − Σ_k μ_k wq_kr − s⁺_r = Y_r    for all outputs r    (shadow price q_r)
//     Σ_j λ_j  unrestricted (CRS),  = 1 (VRS),  ≤ 1 (NIRS),  ≥ 1 (NDRS)
//     λ, μ, s⁻, s⁺ ≥ 0
//
// μ belongs to the weights restrictions W (p, q) ≥ 0. Each restriction k allows the technology
// the trade-off it describes. Without restrictions the sums over k are empty.

export interface Slacks {
  slackIn: Variables;
  slackOut: Variables;
}

/** Adds the variables of the technology and returns its slacks for use in the objectives. */
export function addTechnology(
  m: Model,
  problem: DeaProblem,
  target: { X: (i: number) => Expr | number; Y: (r: number) => Expr | number },
): Slacks {
  const { inputs, outputs, dmus, x, y, restrictions, wp, wq, returnsToScale } = problem;
  const lambda = m.nonNegative("λ", dmus);
  const mu = m.nonNegative("μ", restrictions);
  const slackIn = m.nonNegative("s⁻", inputs);
  const slackOut = m.nonNegative("s⁺", outputs);

  for (const i of inputs) {
    const used = sum(dmus, j => lambda[j].times(x[j][i])).plus(sum(restrictions, k => mu[k].times(wp[k][i])));
    m.add(used.plus(slackIn[i]).eq(target.X(i)), "p", i);
  }
  for (const r of outputs) {
    const produced = sum(dmus, j => lambda[j].times(y[j][r])).minus(sum(restrictions, k => mu[k].times(wq[k][r])));
    m.add(produced.minus(slackOut[r]).eq(target.Y(r)), "q", r);
  }

  const intensity = sum(dmus, j => lambda[j]);
  switch (returnsToScale) {
    case "CRS": break;
    case "VRS": m.add(intensity.eq(1)); break;
    case "NIRS": m.add(intensity.leq(1)); break;
    case "NDRS": m.add(intensity.geq(1)); break;
  }
  return { slackIn, slackOut };
}

/** Sum of the slacks that the DMU can control. */
export const slackSum = (problem: DeaProblem, { slackIn, slackOut }: Slacks): Expr =>
  sum(problem.discretionaryInputs, i => slackIn[i]).plus(sum(problem.discretionaryOutputs, r => slackOut[r]));
