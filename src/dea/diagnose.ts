// Evaluates one DMU again and reports how the solver proceeds.
import type { Highs } from "highs";
import { Diagnosis } from "../lp/diagnosis.ts";
import { createEvaluator } from "./evaluator.ts";
import { resultTitle } from "./jobs.ts";
import type { Dataset, Job, ModelSpec, WeightsRestrictions } from "./types.ts";

export interface DiagnosisReport {
  title: string;
  log: string;
  /** Files in the format .lp. Only minAverage needs more than one LP. */
  lps: string[];
}

export function diagnose(
  highs: Highs, spec: ModelSpec, data: Dataset, restrictions: WeightsRestrictions | null, job: Job, o: number,
): DiagnosisReport {
  const diagnosis = new Diagnosis();
  const { status, score } = createEvaluator(highs, spec, data, restrictions, job).evaluate(o, diagnosis);
  const title = `${resultTitle(data, spec, restrictions, job)} DMU ${data.dmuNames[o]}`;
  const introduction = [
    title,
    `HiGHS ${highs.version.string}`,
    `Status: ${status}, score: ${score === Infinity ? "big" : Number.isNaN(score) ? "none" : score}`,
    "",
    "All data are divided by the column means. The LPs contain only the DMUs that are needed;",
    "lambda_12 belongs to the 12th DMU of the data. Maximization is written as minimization of",
    "the negative objective. The additive objective is divided by the largest column mean in it.",
    "An LP file holds the LP of the first objective, or the first LP that failed.",
  ];
  return { title, log: `${introduction.join("\n")}\n${diagnosis.log}`, lps: diagnosis.lps };
}
