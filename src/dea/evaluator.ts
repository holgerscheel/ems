import type { Highs } from "highs";
import type { Diagnosis } from "../lp/diagnosis.ts";
import { ConvexEvaluator } from "./convex.ts";
import { NonconvexEvaluator } from "./nonconvex.ts";
import type { Dataset, DmuResult, Job, ModelSpec, WeightsRestrictions } from "./types.ts";

export interface Evaluator {
  /** Computes the result of the DMU with index o. A diagnosis records the LPs, if there are any. */
  evaluate(o: number, diagnosis?: Diagnosis): DmuResult;
}

export function createEvaluator(
  highs: Highs, spec: ModelSpec, data: Dataset, restrictions: WeightsRestrictions | null, job: Job,
): Evaluator {
  return spec.structure === "convex"
    ? new ConvexEvaluator(highs, spec, data, restrictions, job)
    : new NonconvexEvaluator(spec, data, job);
}
