// Turns the cells of a file into input output data and weights restrictions.
// The format is that of EMS 1.3: names in the first row and column, inputs marked {I} or {IN},
// outputs {O} or {ON}, where N stands for non-discretionary.
import type { Dataset, Factor, WeightsRestrictions } from "../dea/types.ts";

/** Cells by row and column: numbers, texts or empty (null or missing). */
export type Cells = unknown[][];

const isEmpty = (cell: unknown) => cell === null || cell === undefined || String(cell).trim() === "";
const text = (cell: unknown) => (isEmpty(cell) ? "" : String(cell).trim());

const kindOf = (name: string) => /\{(I|IN|O|ON)\}/.exec(name)?.[1];

interface TableRow {
  /** Row in the file, counted from 1 */
  line: number;
  name: string;
  /** Cells to the right of the name */
  cells: unknown[];
}

/** Splits a table into column names and rows. Empty rows and empty columns around it do not count. */
function readTable(cells: Cells): { names: string[]; rows: TableRow[] } {
  const used = cells.map((row, k) => ({ line: k + 1, row })).filter(({ row }) => row.some(cell => !isEmpty(cell)));
  if (used.length === 0) throw new Error("The table is empty.");
  let first = Infinity;
  let last = 0;
  for (const { row } of used) {
    first = Math.min(first, row.findIndex(cell => !isEmpty(cell)));
    last = Math.max(last, row.findLastIndex(cell => !isEmpty(cell)));
  }
  if (last === first) throw new Error("There is only one column. Text files need tabs between the columns.");
  const header = used[0].row;
  if (kindOf(text(header[first]))) {
    if (first === 0) throw new Error("The first column must contain names, not an input or output.");
    first--; // an empty column for the names
  }
  const names = Array.from({ length: last - first }, (_, c) => text(header[first + 1 + c]));
  const unnamed = names.indexOf("");
  if (unnamed >= 0)
    throw new Error(`Column ${first + unnamed + 2} has no name in row ${used[0].line}, which must name all inputs and outputs.`);
  const rows = used.slice(1).map(({ line, row }) =>
    ({ line, name: text(row[first]), cells: names.map((_, c) => row[first + 1 + c]) }));
  return { names, rows };
}

/** Accepts numbers and texts like 12, -0.5, 0,5 or 1.2e3. */
function toNumber(cell: unknown): number {
  if (typeof cell === "number") return cell;
  const value = text(cell);
  return /^[+-]?(\d+([.,]\d*)?|[.,]\d+)(e[+-]?\d+)?$/i.test(value) ? Number(value.replace(",", ".")) : NaN;
}

export function parseData(cells: Cells, fileName: string): Dataset {
  const { names, rows } = readTable(cells);
  const columns = names.map((name, c) => ({ name, c, kind: kindOf(name) }));
  const unknown = columns.find(column => !column.kind);
  if (unknown) throw new Error(`The column "${unknown.name}" is not marked with {I}, {O}, {IN} or {ON}.`);
  const inputColumns = columns.filter(column => column.kind!.startsWith("I"));
  const outputColumns = columns.filter(column => column.kind!.startsWith("O"));
  if (inputColumns.length === 0 || outputColumns.length === 0)
    throw new Error("The first row must name at least one input {I} and one output {O}.");
  if (rows.length === 0) throw new Error("There are no DMUs below the first row.");

  const value = ({ line, name: dmu, cells }: TableRow, { name, c }: { name: string; c: number }): number => {
    const number = toNumber(cells[c]);
    if (Number.isFinite(number)) return number;
    const found = isEmpty(cells[c]) ? "nothing" : `"${text(cells[c])}"`;
    throw new Error(`Row ${line} (${dmu || "no name"}), column "${name}": expected a number, found ${found}.`);
  };
  const factor = ({ name, kind }: { name: string; kind?: string }): Factor => ({ name, discretionary: !kind!.endsWith("N") });
  return {
    name: fileName,
    dmuNames: rows.map(({ name }, k) => name || `DMU ${k + 1}`),
    inputs: inputColumns.map(factor),
    outputs: outputColumns.map(factor),
    x: rows.map(row => inputColumns.map(column => value(row, column))),
    y: rows.map(row => outputColumns.map(column => value(row, column))),
  };
}

/** Names of the columns with negative values. EMS computes with them, but the user should know. */
export function negativeColumns({ inputs, outputs, x, y }: Dataset): string[] {
  const names = (factors: Factor[], rows: number[][]) =>
    factors.filter((_, k) => rows.some(row => row[k] < 0)).map(factor => factor.name);
  return [...names(inputs, x), ...names(outputs, y)];
}

/** The columns must have the same names and order as in the data file. Empty cells count as 0. */
export function parseWeights(cells: Cells, fileName: string, data: Dataset): WeightsRestrictions {
  const { names, rows } = readTable(cells);
  const expected = [...data.inputs, ...data.outputs].map(factor => factor.name);
  if (new Set(expected).size < expected.length)
    throw new Error("Weights restrictions need a different name for every column of the data.");
  // The data file may list its columns in any order, so compare names, not kinds.
  const position = expected.map(name => names.indexOf(name));
  const missing = expected.find((_, k) => position[k] < 0);
  if (missing) throw new Error(`The weights restrictions have no column "${missing}".`);
  const extra = names.find(name => !expected.includes(name));
  if (extra !== undefined) throw new Error(`The column "${extra}" of the weights restrictions is not in the data.`);
  const repeated = names.find((name, c) => names.indexOf(name) !== c);
  if (repeated) throw new Error(`The weights restrictions have more than one column "${repeated}".`);
  if (rows.length === 0) throw new Error("There are no weights restrictions below the first row.");

  const value = ({ line, name, cells }: TableRow, k: number): number => {
    const cell = cells[position[k]];
    const number = isEmpty(cell) ? 0 : toNumber(cell);
    if (Number.isFinite(number)) return number;
    throw new Error(`Row ${line} (${name || "no name"}), column "${expected[k]}": "${text(cell)}" is not a number.`);
  };
  const m = data.inputs.length;
  return {
    name: fileName,
    rowNames: rows.map(({ name }, k) => name || String(k + 1)),
    wp: rows.map(row => data.inputs.map((_, i) => value(row, i))),
    wq: rows.map(row => data.outputs.map((_, r) => value(row, m + r))),
  };
}
