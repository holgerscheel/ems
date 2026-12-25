// The vocabulary of the program: data, model choices and results.

export type Structure = "convex" | "nonconvex";
/** Constant, variable, nonincreasing, nondecreasing */
export type ReturnsToScale = "CRS" | "VRS" | "NIRS" | "NDRS";
export type Distance = "RAD" | "ADD" | "MAXAVG" | "MINAVG";
export type Orientation = "IN" | "OUT" | "NON";

/** One input or output column of the data file. */
export interface Factor {
  /** Column name as in the file, including {I}, {O}, {IN} or {ON} */
  name: string;
  /** Can the DMUs control it? False for {IN} and {ON}. */
  discretionary: boolean;
}

/** Input output data, one row per DMU. */
export interface Dataset {
  /** File name */
  name: string;
  dmuNames: string[];
  inputs: Factor[];
  outputs: Factor[];
  /** x[j][i]: input i of DMU j */
  x: number[][];
  /** y[j][r]: output r of DMU j */
  y: number[][];
}

/** Weights restrictions W (p, q) >= 0, one row per restriction. */
export interface WeightsRestrictions {
  /** File name */
  name: string;
  rowNames: string[];
  /** wp[k][i]: coefficient of input weight p_i in restriction k */
  wp: number[][];
  /** wq[k][r]: coefficient of output weight q_r in restriction k */
  wq: number[][];
}

/** What the user chooses under "Run model". */
export interface ModelSpec {
  structure: Structure;
  returnsToScale: ReturnsToScale;
  distance: Distance;
  orientation: Orientation;
  /** Exclude the DMU under evaluation from the technology (radial distance only) */
  superefficiency: boolean;
  restrictWeights: boolean;
}

/** Which DMUs get a score, and which ones build the technology. */
export interface Job {
  /** Added to the title of the result, e.g. "Window0" */
  label: string;
  evaluation: number[];
  technology: number[];
}

/**
 * "undefined": by definition, the DMU has no score. "solver failed": it may have one, but the
 * solver gave up for numerical reasons.
 */
export type Status = "efficient" | "weakly efficient" | "inefficient" | "undefined" | "solver failed";

export interface Benchmark {
  dmu: number;
  lambda: number;
}

/** A list of DMUs. Long lists are cut, `count` is always the full number. */
export interface DmuList {
  count: number;
  dmus: number[];
}

/**
 * Score and distances of one DMU, in the units of the data file.
 * Factors are NaN where the distance does not measure an input or output.
 */
export interface Measurement {
  /**
   * Infinity is shown as "big": the DMU stays efficient however much it worsens, or it lies
   * outside a technology that it does not belong to. NaN: there is no score, see Status.
   */
  score: number;
  /** Tiny slacks are already set to 0. NaN: the slacks are unbounded. */
  inputSlacks: number[];
  outputSlacks: number[];
  /** θ_i and φ_r of the average measures, empty for other distances */
  inputFactors: number[];
  outputFactors: number[];
}

export interface DmuResult extends Measurement {
  status: Status;
  benchmarks: Benchmark[];
  /**
   * Weights (shadow prices) p and q, empty for the nonconvex technology. If the score is "big",
   * they show why, see bigScore() in convex.ts.
   */
  inputWeights: number[];
  outputWeights: number[];
  /** Nonconvex technology only: DMUs that dominate this one, and DMUs dominated by it */
  dominatedBy?: DmuList;
  dominates?: DmuList;
}
