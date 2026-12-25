// Records how HiGHS solves the LPs of one DMU, for the button "Diagnose". Normal runs do not
// use this file.
import type { Highs, Model as HighsModel } from "highs";

export class Diagnosis {
  /** What HiGHS reports, with headings from solve.ts */
  log = "";
  /** The LPs in the file format .lp, see keepLp() in solve.ts */
  readonly lps: string[] = [];

  note(text: string): void {
    this.log += `\n=== ${text}\n\n`;
  }

  /** Like lp.run(), but with logging. */
  run(highs: Highs, lp: HighsModel): void {
    lp.options.set({ output_flag: true, log_to_console: false, log_dev_level: 2 });
    lp.run({ [highs.constants.callbackType.logging]: event => { this.log += event.message; } });
  }
}

const ASCII: Record<string, string> = {
  "λ": "lambda", "μ": "mu", "s⁻": "s_in", "s⁺": "s_out",
  "θ": "theta", "φ": "phi", "α": "alpha", "β": "beta", "δ": "delta",
};

/** Name of a variable or constraint in an LP file, e.g. lambda_12 for the 12th DMU of the data. */
export const lpName = (name: string, index: number) => `${ASCII[name] ?? name}_${index + 1}`;
