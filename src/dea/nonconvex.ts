// Evaluates single DMUs against the nonconvex technology (free disposal hull, FDH).
//
//   (X, Y) ∈ T  if and only if some DMU j has  x_j ≤ X  and  y_j ≥ Y
//
// No LP is needed: each DMU j is tried as the only benchmark, and the best one gives the score.
// The distances are the same as for the convex technology, see src/models. minAverage is not
// available, because its LPs rely on a convex technology.

import { improvement, positionByImprovement, scoreFor } from "../models/problem.ts";
import { columnMean } from "./convex.ts";
import type { Dataset, Distance, DmuList, DmuResult, Job, ModelSpec } from "./types.ts";

/** The distances that gain() can compute. A new one has to be added there first. */
const DISTANCES: Distance[] = ["RAD", "ADD", "MAXAVG"];
/** Differences up to this size are rounding errors, relative to the score or the column mean. */
const TIE = 1e-9;
const MAX_LIST = 100;

/** What DMU j as a benchmark means for the DMU under evaluation. */
interface Candidate {
  j: number;
  /** Improvement of the measured factors, by which candidates are compared */
  gain: number;
  inputSlacks: number[];
  outputSlacks: number[];
}

export class NonconvexEvaluator {
  private readonly spec: ModelSpec;
  private readonly data: Dataset;
  private readonly job: Job;
  private readonly unitX: number[];
  private readonly unitY: number[];

  constructor(spec: ModelSpec, data: Dataset, job: Job) {
    if (!DISTANCES.includes(spec.distance))
      throw new Error(`The distance ${spec.distance} is not available for the nonconvex technology.`);
    this.spec = spec;
    this.data = data;
    this.job = job;
    this.unitX = data.inputs.map((_, i) => columnMean(data.x, i));
    this.unitY = data.outputs.map((_, r) => columnMean(data.y, r));
  }

  evaluate(o: number): DmuResult {
    const { data, spec: { distance, orientation, superefficiency } } = this;
    const technology = this.job.technology.filter(j => !(superefficiency && j === o));
    const lists = {
      dominatedBy: listDmus(this.job.technology.filter(j => dominates(data, j, o))),
      dominates: this.job.technology.includes(o)
        ? listDmus(this.job.evaluation.filter(j => dominates(data, o, j)))
        : { count: 0, dmus: [] },
    };
    const nan = (list: unknown[]) => list.map(() => NaN);
    const empty = {
      benchmarks: [], inputWeights: [], outputWeights: [], inputFactors: [], outputFactors: [],
      inputSlacks: nan(data.inputs), outputSlacks: nan(data.outputs), ...lists,
    };
    if (distance !== "ADD" && !this.isMeasurable(o)) return { ...empty, status: "undefined", score: NaN };

    // The best gain first; the comparison is cheap, details follow for the winners only.
    let best = -Infinity;
    const gains = technology.map(j => {
      const gain = this.gain(j, o);
      if (gain > best) best = gain;
      return gain;
    });
    if (best === -Infinity) return { ...empty, status: "efficient", score: Infinity };

    const tolerance = TIE * (distance === "ADD" ? best : Math.max(1, Math.abs(best)));
    const winners = technology
      .filter((_, k) => gains[k] >= best - tolerance)
      .map(j => this.candidate(j, o, best));
    const slackSum = ({ inputSlacks, outputSlacks }: Candidate) =>
      inputSlacks.reduce((total, s, i) => total + (data.inputs[i].discretionary ? s / this.unitX[i] : 0), 0) +
      outputSlacks.reduce((total, s, r) => total + (data.outputs[r].discretionary ? s / this.unitY[r] : 0), 0);
    const chosen = winners.reduce((a, b) => (slackSum(b) > slackSum(a) + TIE ? b : a));

    const score = distance === "ADD" ? best : scoreFor(best, orientation);
    const position = distance === "ADD"
      ? (best > 0 ? "inside" : "frontier")
      : positionByImprovement(improvement(score, orientation));
    return {
      ...lists,
      score,
      status: position === "inside" ? "inefficient"
        : position === "frontier" && slackSum(chosen) > TIE ? "weakly efficient" : "efficient",
      benchmarks: winners.map(({ j }) => ({ dmu: j, lambda: 1 })),
      inputSlacks: chosen.inputSlacks,
      outputSlacks: chosen.outputSlacks,
      inputFactors: distance === "MAXAVG" ? data.inputs.map((_, i) => this.factor(true, i, chosen.j, o)) : [],
      outputFactors: distance === "MAXAVG" ? data.outputs.map((_, r) => this.factor(false, r, chosen.j, o)) : [],
      inputWeights: [],
      outputWeights: [],
    };
  }

  /** Does the distance measure this factor? Oriented distances look at one side only. */
  private isMeasured(isInput: boolean, index: number): boolean {
    const { orientation } = this.spec;
    return (isInput ? this.data.inputs : this.data.outputs)[index].discretionary
      && orientation !== (isInput ? "OUT" : "IN");
  }

  private isMeasurable(o: number): boolean {
    const { data } = this;
    return data.inputs.some((_, i) => this.isMeasured(true, i) && data.x[o][i] > 0)
      || data.outputs.some((_, r) => this.isMeasured(false, r) && data.y[o][r] > 0);
  }

  /** Improvement of DMU o if j is its benchmark, -Infinity if j cannot be its benchmark. */
  private gain(j: number, o: number): number {
    const { data, spec: { distance } } = this;
    const radial = distance === "RAD";
    let smallest = Infinity;
    let required = -Infinity;
    let total = 0;
    let count = 0;
    const consider = (isInput: boolean, index: number, own: number, slack: number): boolean => {
      const measured = this.isMeasured(isInput, index);
      // The radial distance may be negative (superefficiency), so its factors may get worse.
      if (slack < 0 && !(radial && measured && own !== 0)) return false;
      if (!measured) return true;
      if (distance === "ADD") total += this.clean(slack, isInput, index);
      else if (own > 0) {
        smallest = Math.min(smallest, slack / own);
        total += slack / own;
        count++;
      } else if (own < 0) required = Math.max(required, slack / own); // gets worse with the gain
      return true;
    };
    for (let i = 0; i < data.inputs.length; i++)
      if (!consider(true, i, data.x[o][i], data.x[o][i] - data.x[j][i])) return -Infinity;
    for (let r = 0; r < data.outputs.length; r++)
      if (!consider(false, r, data.y[o][r], data.y[j][r] - data.y[o][r])) return -Infinity;
    if (radial) return smallest >= required - TIE ? smallest : -Infinity;
    return distance === "ADD" ? total : total / count;
  }

  /** Sets a slack to 0 if it is only a rounding error. */
  private clean(slack: number, isInput: boolean, index: number): number {
    return slack > TIE * (isInput ? this.unitX : this.unitY)[index] ? slack : 0;
  }

  /** Slacks that remain after the measured improvement. */
  private candidate(j: number, o: number, gain: number): Candidate {
    const { data, spec: { distance } } = this;
    const share = (isInput: boolean, index: number) =>
      distance === "RAD" && this.isMeasured(isInput, index) ? gain : 0;
    const covered = (isInput: boolean, index: number, own: number) =>
      distance === "MAXAVG" && this.isMeasured(isInput, index) && own > 0;
    return {
      j,
      gain,
      inputSlacks: data.x[o].map((own, i) =>
        covered(true, i, own) ? 0 : this.clean((1 - share(true, i)) * own - data.x[j][i], true, i)),
      outputSlacks: data.y[o].map((own, r) =>
        covered(false, r, own) ? 0 : this.clean(data.y[j][r] - (1 + share(false, r)) * own, false, r)),
    };
  }

  /** Factor θ_i or φ_r of the maxAverage distance. */
  private factor(isInput: boolean, index: number, j: number, o: number): number {
    const { x, y } = this.data;
    const own = isInput ? x[o][index] : y[o][index];
    if (!this.isMeasured(isInput, index) || own <= 0) return NaN;
    const ratio = (isInput ? x[j][index] : y[j][index]) / own;
    if (this.spec.orientation !== "NON") return ratio;
    return isInput ? 1 - ratio : ratio - 1;
  }
}

/** j is at least as good as o in every input and output, and better in at least one. */
function dominates({ x, y }: Dataset, j: number, o: number): boolean {
  let better = false;
  for (let i = 0; i < x[o].length; i++) {
    if (x[j][i] > x[o][i]) return false;
    if (x[j][i] < x[o][i]) better = true;
  }
  for (let r = 0; r < y[o].length; r++) {
    if (y[j][r] < y[o][r]) return false;
    if (y[j][r] > y[o][r]) better = true;
  }
  return better;
}

const listDmus = (dmus: number[]): DmuList => ({ count: dmus.length, dmus: dmus.slice(0, MAX_LIST) });
