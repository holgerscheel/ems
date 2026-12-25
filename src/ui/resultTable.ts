// Turns data and results into table columns. Screen, clipboard and saved files therefore always
// have the same content.
import type { Dataset, DmuList, DmuResult, Job, ModelSpec } from "../dea/types.ts";
import { formatData, formatNumber, type Format } from "./format.ts";
import type { Cell, Column, Row } from "./table.ts";

export interface Table {
  columns: Column[];
  rows: Row[];
}

export function dataTable(data: Dataset): Table {
  return {
    columns: [
      { title: "DMU" },
      ...[...data.inputs, ...data.outputs].map(({ name }) => ({ title: name, format: formatData })),
    ],
    rows: data.dmuNames.map((name, j) => ({ cells: [name, ...data.x[j], ...data.y[j]] })),
  };
}

/** `results` belong to the DMUs in job.evaluation, in the same order. */
export function resultTable(data: Dataset, spec: ModelSpec, job: Job, results: DmuResult[], format: Format): Table {
  const resultOf = new Map(job.evaluation.map((dmu, k) => [dmu, results[k]]));
  const inTechnology = new Set(job.technology);
  const dmus = [...new Set([...job.evaluation, ...job.technology])].sort((a, b) => a - b);

  const benchmarkFor = countBenchmarks(job, results);
  const columns = resultColumns(data, spec, format);
  return {
    columns: columns.map(({ title, hint, format }) => ({ title, hint, format })),
    rows: dmus.map(o => {
      const name = inTechnology.has(o) ? data.dmuNames[o] : `{X} ${data.dmuNames[o]}`;
      const result = resultOf.get(o);
      return {
        highlight: result?.status === "efficient",
        dmu: result && o,
        solverFailed: result?.status === "solver failed",
        cells: columns.map(column => cell(column.value({ o, name, result, timesBenchmark: benchmarkFor.get(o) ?? 0 }))),
      };
    }),
  };
}

/** How many other DMUs use each DMU as a benchmark. */
function countBenchmarks(job: Job, results: DmuResult[]): Map<number, number> {
  const counts = new Map<number, number>();
  job.evaluation.forEach((o, k) => {
    if (results[k].status === "efficient") return;
    for (const { dmu } of results[k].benchmarks) if (dmu !== o) counts.set(dmu, (counts.get(dmu) ?? 0) + 1);
  });
  return counts;
}

interface Entry {
  o: number;
  name: string;
  /** Missing for DMUs that only build the technology */
  result: DmuResult | undefined;
  timesBenchmark: number;
}
interface ResultColumn extends Column {
  value(entry: Entry): Cell | undefined;
}

const cell = (value: Cell | undefined): Cell => (value === undefined ? "" : Number.isNaN(value) ? "–" : value);

function resultColumns(data: Dataset, spec: ModelSpec, format: Format): ResultColumn[] {
  const nonconvex = spec.structure === "nonconvex";
  const decimals = (count: number) => (value: number) => formatNumber(value, count);
  const names = (list: DmuList | undefined) => {
    if (!list) return undefined;
    const more = list.count - list.dmus.length;
    return list.dmus.map(j => data.dmuNames[j]).join("; ") + (more > 0 ? `; … (${more} more)` : "");
  };
  /** One column per input and output */
  const perFactor = (mark: string, format: (value: number) => string, value: (result: DmuResult, o: number, isInput: boolean, k: number) => number) =>
    [...data.inputs.map((factor, k) => ({ factor, k, isInput: true })), ...data.outputs.map((factor, k) => ({ factor, k, isInput: false }))]
      .map(({ factor, k, isInput }): ResultColumn => ({
        title: `${factor.name} {${mark}}`,
        format,
        value: ({ result, o }) => result && value(result, o, isInput, k),
      }));

  const benchmarks: ResultColumn[] = [
    {
      title: "Benchmarks",
      hint: nonconvex ? "Reference DMUs" : "Reference DMUs with their intensities λ",
      value: ({ result }) => {
        if (!result || result.status === "efficient") return "";
        return result.benchmarks
          .map(({ dmu, lambda }) => data.dmuNames[dmu] + (nonconvex ? "" : ` (${formatNumber(lambda, format.intensities)})`)).join("; ");
      },
    },
    {
      title: "Benchmark for",
      hint: "Number of other DMUs that use this DMU as a benchmark",
      value: ({ timesBenchmark }) => timesBenchmark,
    },
  ];
  const weights = perFactor(format.weightsAs === "virtual" ? "V" : "W", decimals(format.weights), (result, o, isInput, k) => {
    const weight = (isInput ? result.inputWeights : result.outputWeights)[k];
    return format.weightsAs === "pure" ? weight : weight * (isInput ? data.x : data.y)[o][k];
  });
  const dominance: ResultColumn[] = [
    { title: "No. dominated by", hint: "Number of DMUs that dominate this DMU", value: ({ result }) => result?.dominatedBy?.count },
    { title: "Dominated by", value: ({ result }) => names(result?.dominatedBy) },
    { title: "No. dominating", hint: "Number of DMUs that this DMU dominates", value: ({ result }) => result?.dominates?.count },
    { title: "Dominating", value: ({ result }) => names(result?.dominates) },
  ];
  const factors = perFactor("F", decimals(format.score + 2), (result, _, isInput, k) =>
    (isInput ? result.inputFactors : result.outputFactors)[k]);
  const slacks = perFactor("S", decimals(format.slacks), (result, _, isInput, k) =>
    (isInput ? result.inputSlacks : result.outputSlacks)[k]);

  return [
    { title: "DMU", hint: "{X}: not part of the technology", value: ({ name }) => name },
    {
      title: "Score",
      hint: "big: the DMU stays efficient however much its inputs or outputs worsen, or it lies outside the technology",
      format: value => value === Infinity ? "big"
        : spec.distance === "ADD" ? formatNumber(value, format.score) : `${formatNumber(value * 100, format.score)}%`,
      value: ({ result }) => result?.score,
    },
    { title: "Status", value: ({ result }) => result?.status },
    ...benchmarks,
    ...(nonconvex ? dominance : weights),
    ...(spec.distance === "MAXAVG" || spec.distance === "MINAVG" ? factors : []),
    ...slacks,
  ];
}
