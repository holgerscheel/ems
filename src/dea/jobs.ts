// Plans which DMUs are evaluated against which technology.
import type { Dataset, Job, ModelSpec, WeightsRestrictions } from "./types.ts";

export type Selection =
  /** Program efficiency: any choice of DMUs */
  | { mode: "manual"; evaluation: number[]; technology: number[] }
  /** Window analysis: each window of `width` consecutive periods is evaluated on its own */
  | { mode: "window"; periods: number; width: number }
  /** Malmquist: the DMUs of period t are evaluated against the technology of period t + 1 */
  | { mode: "malmquist"; periods: number };

/** Panel data must be sorted by period, with the same DMUs in the same order in each period. */
export function planJobs(selection: Selection, dmuCount: number): Job[] {
  if (selection.mode === "manual") {
    const { evaluation, technology } = selection;
    if (evaluation.length === 0 || technology.length === 0)
      throw new Error("Select at least one DMU for Evaluation and one for Technology.");
    return [{ label: "", evaluation, technology }];
  }

  const { periods } = selection;
  if (!Number.isInteger(periods) || periods < 1 || dmuCount % periods !== 0)
    throw new Error(`The number of rows (${dmuCount}) must be a multiple of the number of periods.`);
  const perPeriod = dmuCount / periods;
  const rows = (firstPeriod: number, count: number) =>
    Array.from({ length: count * perPeriod }, (_, k) => firstPeriod * perPeriod + k);
  const times = (count: number) => Array.from({ length: count }, (_, t) => t);

  if (selection.mode === "window") {
    const { width } = selection;
    if (!Number.isInteger(width) || width < 1 || width > periods)
      throw new Error("The window width must be between 1 and the number of periods.");
    return times(periods - width + 1).map(t => ({
      label: `Window${t}`, evaluation: rows(t, width), technology: rows(t, width),
    }));
  }
  if (periods < 2) throw new Error("Malmquist indices need at least 2 periods.");
  return times(periods - 1).map(t => ({
    label: `Malmquist-E(${t})-T(${t + 1})`, evaluation: rows(t, 1), technology: rows(t + 1, 1),
  }));
}

/** Title of a result as in EMS 1.3, e.g. "example.xlsx CRS RAD IN WR-example". */
export function resultTitle(data: Dataset, spec: ModelSpec, restrictions: WeightsRestrictions | null, job: Job): string {
  return [
    data.name,
    spec.structure === "nonconvex" ? "FDH" : spec.returnsToScale,
    spec.distance,
    spec.orientation,
    spec.superefficiency ? "SUPER" : "",
    spec.restrictWeights && restrictions ? `WR-${restrictions.name.replace(/\.[^.]*$/, "")}` : "",
    job.label,
  ].filter(Boolean).join(" ");
}
