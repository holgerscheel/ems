// Solves DEA models with HiGHS. This is the only file that calls the solver.
//
// With many DMUs almost all λ_j are zero. Each LP therefore starts with a small reference set.
// After solving, the reduced costs of all other DMUs are checked, and those that can still
// improve the result are added. Once there are none left, the solution is optimal for the LP
// with all DMUs as well (column generation).

import type { Highs, Model as HighsModel, SparseEntriesInput } from "highs";
import { lpName, type Diagnosis } from "./diagnosis.ts";
import { Expr, type Model } from "./model.ts";

const TOLERANCE = 1e-7;
const NEW_DMUS_PER_ROUND = 20;

/**
 * The λ columns of all DMUs in the technology. Each column lists the coefficients in all
 * constraints, then in the first objective, then in the second objective.
 *
 * This order suits both stages: in the second stage the first objective has become the last
 * constraint, and the costs are found one position further on.
 */
export interface ColumnTable {
  /** DMU behind each column */
  dmus: readonly number[];
  width: number;
  values: Float64Array;
}

export interface Solution {
  outcome: "optimal";
  /** Value of the first objective */
  score: number;
  /** Values of a variable family by index, e.g. values("λ") */
  values(name: string): Map<number, number>;
  /**
   * Shadow prices of the constraints with this name, for the first objective written as a
   * minimization. A row "… >= b" has a price >= 0, a row "… <= b" a price <= 0.
   */
  prices(name: string): Map<number, number>;
  /** The second objective grows without bound; `values` then belongs to the first one only. */
  secondObjectiveUnbounded: boolean;
}

/**
 * If a model is infeasible, there are prices that prove it: every variable has a reduced cost
 * >= 0 for an objective of 0, but the constraints are worth more than 0 in total. They have the
 * same signs as those of a solution.
 */
export interface Infeasible {
  outcome: "infeasible";
  prices: Solution["prices"];
}

/** "failed" means that the solver gave up for numerical reasons. */
export type NoSolution = Infeasible | { outcome: "unbounded" | "failed" };
type Outcome = "optimal" | NoSolution["outcome"];

/** 0 and 1 are the objectives of the model, "feasibility" minimizes constraint violations. */
type Stage = "feasibility" | 0 | 1;
const STAGE_NAMES = { feasibility: "Search for a feasible solution", 0: "First objective", 1: "Second objective" };

const objective = (model: Model, priority: number) => model.objectives[priority] ?? new Expr();

/** Reads the λ columns from a model. They must not depend on the DMU under evaluation. */
export function columnTable(model: Model): ColumnTable {
  const { first, indices } = model.family("λ");
  const rows = [...model.constraints.map(c => c.expr), objective(model, 0), objective(model, 1)];
  const width = rows.length;
  const values = new Float64Array(indices.length * width);
  rows.forEach((row, k) =>
    row.vars.forEach((variable, t) => {
      const position = variable - first;
      if (position >= 0 && position < indices.length) values[position * width + k] += row.coefs[t];
    }));
  return { dmus: indices, width, values };
}

/**
 * Solves a model for its objectives in turn. `build` sets it up for a given reference set,
 * `columns` holds the columns of all DMUs, `excluded` is a DMU that must not be used. With a
 * `diagnosis`, the steps are recorded.
 */
export function solveWithGrowingReferenceSet(
  highs: Highs,
  build: (dmus: number[]) => Model,
  columns: ColumnTable,
  startSet: readonly number[],
  excluded: number | null = null,
  diagnosis?: Diagnosis,
): Solution | NoSolution {
  const start = startSet.filter(j => j !== excluded);
  const model = build(start);
  const lp = highs.createModel();
  try {
    return new GrowingLp(highs, lp, model, columns, start, excluded, diagnosis).solve();
  } finally {
    lp.dispose();
  }
}

class GrowingLp {
  private readonly highs: Highs;
  private readonly lp: HighsModel;
  private readonly model: Model;
  private readonly columns: ColumnTable;
  /** By position in the column table: DMUs that may not be added (again) */
  private readonly unavailable: Uint8Array;
  /** DMUs added after the start, with the number of their LP column */
  private readonly added: { position: number; lpColumn: number }[] = [];
  private lpColumnCount: number;
  private readonly diagnosis: Diagnosis | undefined;
  /** Diagnosis only: position of the kept LP, and whether the solver failed for it */
  private keptLp: number | null = null;
  private keptLpFailed = false;

  constructor(
    highs: Highs, lp: HighsModel, model: Model, columns: ColumnTable, start: readonly number[], excluded: number | null,
    diagnosis: Diagnosis | undefined,
  ) {
    this.highs = highs;
    this.lp = lp;
    this.model = model;
    this.columns = columns;
    this.lpColumnCount = model.lower.length;
    this.diagnosis = diagnosis;

    const inStart = new Set(start);
    this.unavailable = Uint8Array.from(columns.dmus, j => (inStart.has(j) || j === excluded ? 1 : 0));
    assertSameColumns(columnTable(model), columns);

    lp.options.set({ output_flag: false, presolve: "off" });
    this.load();
  }

  solve(): Solution | NoSolution {
    const { lp, model } = this;
    let outcome = this.optimize(0);
    if (outcome === "infeasible" || outcome === "failed") outcome = this.makeFeasible();
    this.keepLp(false);
    if (outcome === "infeasible") return { outcome, prices: this.pricesOf(lp.getSolution().rowDual) };
    if (outcome !== "optimal") return { outcome };

    const optimum = lp.getObjectiveValue();
    let { colValue, rowDual } = lp.getSolution();
    let added = [...this.added];
    let secondObjectiveUnbounded = false;
    if (model.objectives.length > 1) {
      this.switchToSecondObjective(optimum);
      const second = this.optimize(1);
      if (second === "optimal") {
        colValue = lp.getSolution().colValue;
        added = this.added;
      } else if (second === "unbounded") secondObjectiveUnbounded = true;
      else return { outcome: "failed" };
    }

    return {
      outcome: "optimal",
      score: model.scoreSign * (optimum + objective(model, 0).constant),
      secondObjectiveUnbounded,
      values: name => {
        const { first, indices } = model.family(name);
        const result = new Map(indices.map((index, k) => [index, colValue[first + k]]));
        if (name === "λ")
          for (const { position, lpColumn } of added) result.set(this.columns.dmus[position], colValue[lpColumn]);
        return result;
      },
      prices: this.pricesOf(rowDual),
    };
  }

  private pricesOf(rowDual: Float64Array): Solution["prices"] {
    return name => new Map([...this.model.namedRows.get(name) ?? []].map(([index, row]) => [index, rowDual[row]]));
  }

  /** Solves and enlarges the reference set until no DMU improves the current objective. */
  private optimize(stage: Stage): Outcome {
    for (;;) {
      this.diagnosis?.note(`${STAGE_NAMES[stage]}, LP with ${this.lpColumnCount} variables`);
      const outcome = this.run();
      if (outcome !== "optimal") return outcome;
      const improving = this.improvingDmus(this.lp.getSolution().rowDual, stage);
      if (improving.length === 0) return "optimal";
      for (const position of improving) this.addDmu(position, stage);
    }
  }

  private run(): Outcome {
    const { highs, lp } = this;
    const { optimal, infeasible, unbounded } = highs.constants.modelStatus;
    /** False if there is no result. For numerical trouble, HiGHS either says so or throws an error. */
    const hasResult = (): boolean => {
      try {
        this.diagnosis ? this.diagnosis.run(highs, lp) : lp.run();
      } catch (error) {
        if ((error as Error).name !== "HighsError") throw error;
        this.diagnosis?.note((error as Error).message);
        return false;
      }
      return [optimal, infeasible, unbounded].some(s => s === lp.getModelStatus());
    };
    if (!hasResult()) {
      // A fresh start without the old basis often resolves numerical trouble.
      this.diagnosis?.note("No result, second attempt from scratch");
      lp.clearSolver();
      if (!hasResult()) {
        this.diagnosis?.note("The solver failed");
        this.keepLp(true);
        return "failed";
      }
    }
    switch (lp.getModelStatus()) {
      case optimal: return "optimal";
      case infeasible: return "infeasible";
      default: return "unbounded";
    }
  }

  /** Diagnosis only: keeps the current LP as a file. The first LP that failed is never replaced. */
  private keepLp(failed: boolean): void {
    if (!this.diagnosis || this.keptLpFailed) return;
    this.keptLpFailed = failed;
    this.keptLp ??= this.diagnosis.lps.length;
    const { lp, model, columns } = this;
    for (const [name, { first, indices }] of model.families)
      indices.forEach((index, k) => lp.passColName(first + k, lpName(name, index)));
    for (const { position, lpColumn } of this.added) lp.passColName(lpColumn, lpName("λ", columns.dmus[position]));
    for (const [name, rows] of model.namedRows)
      for (const [index, row] of rows) lp.passRowName(row, lpName(name, index));
    this.diagnosis.lps[this.keptLp] = lp.exportModel("lp");
  }

  /**
   * The start set may be too small to satisfy the constraints. This stage lets every
   * constraint be violated at a cost and adds DMUs until no violation is left. If one
   * remains, the LP with all DMUs is infeasible, too, and the prices of this stage prove it.
   * Otherwise it solves the first objective.
   */
  private makeFeasible(): Outcome {
    const { highs, lp, model } = this;
    const costs = () => ({ kind: "range", from: 0, to: this.lpColumnCount - 1 }) as const;
    const firstViolation = this.lpColumnCount;
    lp.changeColsCost(costs(), new Float64Array(this.lpColumnCount));
    model.constraints.forEach((_, row) => {
      for (const sign of [1, -1]) lp.addCol(1, 0, highs.infinity, { indices: [row], values: [sign] });
      this.lpColumnCount += 2;
    });
    const lastViolation = this.lpColumnCount - 1;

    const outcome = this.optimize("feasibility");
    if (outcome !== "optimal") return "failed";
    if (lp.getObjectiveValue() > TOLERANCE) return "infeasible";

    for (let column = firstViolation; column <= lastViolation; column++) lp.changeColBounds(column, 0, 0);
    lp.changeColsCost(costs(), this.objectiveCoefficients(0));
    const result = this.optimize(0);
    return result === "infeasible" ? "failed" : result; // contradicts the stage before
  }

  /** Keeps the optimum of the first objective as a constraint and switches to the second one. */
  private switchToSecondObjective(optimum: number): void {
    this.lp.addRow(-this.highs.infinity, optimum, sparse(this.objectiveCoefficients(0)));
    this.lp.changeColsCost({ kind: "range", from: 0, to: this.lpColumnCount - 1 }, this.objectiveCoefficients(1));
  }

  /** Coefficients of an objective for all current LP columns. */
  private objectiveCoefficients(priority: 0 | 1): Float64Array {
    const { model, columns } = this;
    const result = dense(objective(model, priority), this.lpColumnCount);
    for (const { position, lpColumn } of this.added)
      result[lpColumn] = columns.values[position * columns.width + model.constraints.length + priority];
    return result;
  }

  /** Positions of the DMUs with the most negative reduced costs. */
  private improvingDmus(rowDual: Float64Array, stage: Stage): number[] {
    const { width, values, dmus } = this.columns;
    const numRows = rowDual.length;
    const best: { position: number; reducedCost: number }[] = [];
    for (let position = 0; position < dmus.length; position++) {
      if (this.unavailable[position]) continue;
      const column = position * width;
      let reducedCost = stage === "feasibility" ? 0 : values[column + numRows];
      for (let k = 0; k < numRows; k++) reducedCost -= rowDual[k] * values[column + k];
      if (reducedCost >= -TOLERANCE) continue;
      if (best.length === NEW_DMUS_PER_ROUND) {
        if (reducedCost >= best[best.length - 1].reducedCost) continue;
        best.pop();
      }
      best.push({ position, reducedCost });
      best.sort((a, b) => a.reducedCost - b.reducedCost);
    }
    return best.map(b => b.position);
  }

  private addDmu(position: number, stage: Stage): void {
    const { width, values } = this.columns;
    const numRows = this.model.constraints.length + (stage === 1 ? 1 : 0);
    const column = values.subarray(position * width, (position + 1) * width);
    const cost = stage === "feasibility" ? 0 : column[numRows];
    this.lp.addCol(cost, 0, this.highs.infinity, sparse(column.subarray(0, numRows)));
    this.added.push({ position, lpColumn: this.lpColumnCount++ });
    this.unavailable[position] = 1;
  }

  /** Passes the model with its first objective to HiGHS. */
  private load(): void {
    const { highs, lp, model } = this;
    const numCols = model.lower.length;
    const numRows = model.constraints.length;
    const starts = [0];
    const indices: number[] = [];
    const values: number[] = [];
    for (const { expr } of model.constraints) {
      const row = sparse(dense(expr, numCols));
      indices.push(...row.indices);
      values.push(...row.values);
      starts.push(indices.length);
    }
    const bound = (value: number) =>
      value === Infinity ? highs.infinity : value === -Infinity ? -highs.infinity : value;
    lp.passModel({
      numCols,
      numRows,
      colCost: dense(objective(model, 0), numCols),
      colLower: model.lower.map(bound),
      colUpper: model.lower.map(() => highs.infinity),
      // HiGHS expects constants on the right-hand side.
      rowLower: model.constraints.map(c => bound(c.lower - c.expr.constant)),
      rowUpper: model.constraints.map(c => bound(c.upper - c.expr.constant)),
      matrix: { format: "csr", numRows, numCols, starts, indices, values },
    });
  }
}

function assertSameColumns(actual: ColumnTable, all: ColumnTable): void {
  const positionOf = new Map(all.dmus.map((j, position) => [j, position]));
  actual.dmus.forEach((j, p) => {
    const position = positionOf.get(j);
    if (position === undefined) return;
    for (let k = 0; k < all.width; k++)
      if (actual.values[p * all.width + k] !== all.values[position * all.width + k])
        throw new Error("The λ columns of the model depend on the DMU under evaluation. The solver does not support this.");
  });
}

function dense(expr: Expr, length: number): Float64Array {
  const result = new Float64Array(length);
  expr.vars.forEach((variable, t) => { result[variable] += expr.coefs[t]; });
  return result;
}

function sparse(row: ArrayLike<number>): SparseEntriesInput & { indices: number[]; values: number[] } {
  const indices: number[] = [];
  const values: number[] = [];
  for (let k = 0; k < row.length; k++)
    if (row[k] !== 0) {
      indices.push(k);
      values.push(row[k]);
    }
  return { indices, values };
}
