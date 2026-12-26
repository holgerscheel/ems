// What a DEA model gets, and what it has to provide.

import type { Model } from "../lp/model.ts";
import type { NoSolution, Solution } from "../lp/solve.ts";
import type { Distance, Measurement, Orientation, ReturnsToScale } from "../dea/types.ts";

/** Everything a model needs to set up the LP for one DMU. */
export interface DeaProblem {
  /** Index of the DMU under evaluation */
  o: number;
  /** Indices of the DMUs that span the technology */
  dmus: readonly number[];
  /** Indices of all inputs and outputs */
  inputs: readonly number[];
  outputs: readonly number[];
  /** Those the DMUs can control, i.e. all but {IN} and {ON} */
  discretionaryInputs: readonly number[];
  discretionaryOutputs: readonly number[];
  /** x[j][i]: input i of DMU j; y[j][r]: output r of DMU j. Both are divided by the column mean. */
  x: readonly (readonly number[])[];
  y: readonly (readonly number[])[];
  /** Column means: a slack s⁻_i equals s⁻_i * unitX[i] in the units of the data file. */
  unitX: readonly number[];
  unitY: readonly number[];
  returnsToScale: ReturnsToScale;
  /** Indices of the weights restrictions Σ_i p_i wp_ki + Σ_r q_r wq_kr >= 0 */
  restrictions: readonly number[];
  wp: readonly (readonly number[])[];
  wq: readonly (readonly number[])[];
}

/** Where a DMU lies relative to the technology. */
export type Position = "inside" | "frontier" | "beyond";

/** Sets up an LP for a problem whose technology may be reduced to a few DMUs. */
export type Build = (problem: DeaProblem) => Model;

export interface Evaluated {
  score: number;
  /** Solution that provides intensities, slacks and weights */
  solution: Solution;
  /** Average measures only: factors by index of the input or output */
  factors?: { inputs: Map<number, number>; outputs: Map<number, number> };
}

/** For a score that is a sum of slacks. */
export interface ScoredSlacks {
  /** Inputs and outputs whose slacks are in the sum */
  inputs: readonly number[];
  outputs: readonly number[];
  /** The first objective is the sum divided by this unit, so score and weights are multiplied by it. */
  unit: number;
}

/**
 * A DEA model on the convex technology. The program reads
 *   the variables "λ" (intensities), "s⁻" and "s⁺" (slacks),
 *   the shadow prices "p" (input rows) and "q" (output rows),
 * which addTechnology() provides.
 */
export interface DeaModel {
  distance: Distance;
  orientation: Orientation;
  build: Build;
  /** Only needed if the score is more than the first objective of a single LP. */
  evaluate?(problem: DeaProblem, solve: (build: Build) => Solution | NoSolution): Evaluated | NoSolution;
  /** Only for scores that are a sum of slacks. All other scores need a positive measured factor. */
  scoredSlacks?(problem: DeaProblem): ScoredSlacks;
  /** Position of the DMU, judged by its score. Slacks are checked separately. */
  position(result: Measurement, problem: DeaProblem): Position;
}

/** Inputs and outputs with a relative improvement: discretionary, on the measured side and with a positive value. */
export function measuredFactors(problem: DeaProblem, orientation: Orientation) {
  const { o, x, y, discretionaryInputs, discretionaryOutputs } = problem;
  return {
    inputs: orientation === "OUT" ? [] : discretionaryInputs.filter(i => x[o][i] > 0),
    outputs: orientation === "IN" ? [] : discretionaryOutputs.filter(r => y[o][r] > 0),
  };
}

const SCORE_TOLERANCE = 1e-6;

/** Position by the improvement that is still possible: 0 means on the frontier. */
export function positionByImprovement(improvement: number): Position {
  if (improvement > SCORE_TOLERANCE) return "inside";
  return improvement < -SCORE_TOLERANCE ? "beyond" : "frontier";
}

/** Improvement expressed by a score whose efficient value is 1 (oriented) or 0 (non-oriented). */
export const improvement = (score: number, orientation: Orientation): number =>
  ({ IN: 1 - score, OUT: score - 1, NON: score })[orientation];

/** Score for a given improvement, the inverse of improvement(). */
export const scoreFor = (gain: number, orientation: Orientation): number =>
  ({ IN: 1 - gain, OUT: 1 + gain, NON: gain })[orientation];
