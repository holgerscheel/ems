import type { ModelSpec } from "../dea/types.ts";
import { additiveInput, additiveNonOriented, additiveOutput } from "./additive.ts";
import { maxAverageInput, maxAverageNonOriented, maxAverageOutput } from "./maxAverage.ts";
import { minAverageInput, minAverageNonOriented, minAverageOutput } from "./minAverage.ts";
import type { DeaModel } from "./problem.ts";
import { radialInput, radialNonOriented, radialOutput } from "./radial.ts";

/** All models for the convex technology. Register new models here. */
export const models: readonly DeaModel[] = [
  radialInput, radialOutput, radialNonOriented,
  additiveInput, additiveOutput, additiveNonOriented,
  maxAverageInput, maxAverageOutput, maxAverageNonOriented,
  minAverageInput, minAverageOutput, minAverageNonOriented,
];

export function findModel({ distance, orientation }: ModelSpec): DeaModel {
  const model = models.find(m => m.distance === distance && m.orientation === orientation);
  if (!model) throw new Error(`There is no model ${distance} ${orientation}.`);
  return model;
}
