// A small modelling language for linear programs.
// It lets the files in src/models read like the formulas they implement.

/** Linear expression: a sum of coefficient * variable plus a constant. */
export class Expr {
  readonly vars: number[] = [];
  readonly coefs: number[] = [];
  constant = 0;

  /** Adds factor * other to this expression in place. */
  append(other: Operand, factor: number): void {
    if (typeof other === "number") {
      this.constant += factor * other;
      return;
    }
    for (let t = 0; t < other.vars.length; t++) {
      this.vars.push(other.vars[t]);
      this.coefs.push(factor * other.coefs[t]);
    }
    this.constant += factor * other.constant;
  }

  private combine(other: Operand, factor: number): Expr {
    const result = new Expr();
    result.append(this, 1);
    result.append(other, factor);
    return result;
  }

  plus(other: Operand): Expr { return this.combine(other, 1); }
  minus(other: Operand): Expr { return this.combine(other, -1); }
  times(factor: number): Expr {
    const result = new Expr();
    result.append(this, factor);
    return result;
  }

  leq(right: Operand): Constraint { return new Constraint(this.minus(right), -Infinity, 0); }
  geq(right: Operand): Constraint { return new Constraint(this.minus(right), 0, Infinity); }
  eq(right: Operand): Constraint { return new Constraint(this.minus(right), 0, 0); }
}

export type Operand = Expr | number;

/** Constraint: lower <= expr <= upper. */
export class Constraint {
  readonly expr: Expr;
  readonly lower: number;
  readonly upper: number;
  constructor(expr: Expr, lower: number, upper: number) {
    this.expr = expr;
    this.lower = lower;
    this.upper = upper;
  }
}

/** Sum over an index set: sum(inputs, i => ...) is Σ_i ... */
export function sum(indices: readonly number[], term: (index: number) => Operand): Expr {
  const result = new Expr();
  for (const index of indices) result.append(term(index), 1);
  return result;
}

/** Variables sharing a name, e.g. λ_j for all j in indices. Accessed by index: lambda[j]. */
export type Variables = Record<number, Expr>;

interface VariableFamily {
  first: number;
  indices: readonly number[];
}

export class Model {
  readonly lower: number[] = [];
  readonly constraints: Constraint[] = [];
  /** Objectives in order of priority, all stored as minimization. */
  readonly objectives: Expr[] = [];
  /** -1 if the first objective is really a maximization, otherwise 1. */
  scoreSign = 1;
  /** Named constraints: name -> index -> row */
  readonly namedRows = new Map<string, Map<number, number>>();
  readonly families = new Map<string, VariableFamily>();

  /** One variable without sign restriction. */
  free(name: string): Expr {
    return this.addFamily(name, [0], -Infinity)[0];
  }

  /** Nonnegative variables, one per index. */
  nonNegative(name: string, indices: readonly number[]): Variables {
    return this.addFamily(name, indices, 0);
  }

  minimize(objective: Expr): void { this.setObjective(objective, 0); }
  maximize(objective: Expr): void {
    this.setObjective(objective.times(-1), 0);
    this.scoreSign = -1;
  }
  /** Second objective: optimized among the optimal solutions of the first one. */
  thenMaximize(objective: Expr): void { this.setObjective(objective.times(-1), 1); }

  /**
   * Adds a constraint. With a name and an index, as in add(…, "p", i), its shadow price can
   * be read from the solution.
   */
  add(constraint: Constraint, name?: string, index = 0): void {
    if (name) {
      const rows = this.namedRows.get(name) ?? new Map<number, number>();
      this.namedRows.set(name, rows.set(index, this.constraints.length));
    }
    this.constraints.push(constraint);
  }

  family(name: string): VariableFamily {
    const family = this.families.get(name);
    if (!family) throw new Error(`The model has no variable "${name}".`);
    return family;
  }

  private setObjective(objective: Expr, priority: number): void {
    if (this.objectives.length !== priority)
      throw new Error("Call minimize or maximize exactly once, then thenMaximize at most once.");
    this.objectives.push(objective);
  }

  private addFamily(name: string, indices: readonly number[], lower: number): Variables {
    if (this.families.has(name)) throw new Error(`Variable "${name}" is defined twice.`);
    this.families.set(name, { first: this.lower.length, indices });
    const byIndex: Variables = {};
    for (const index of indices) {
      const variable = new Expr();
      variable.vars.push(this.lower.length);
      variable.coefs.push(1);
      byIndex[index] = variable;
      this.lower.push(lower);
    }
    return byIndex;
  }
}
