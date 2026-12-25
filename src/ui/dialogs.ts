// The dialogs "Run model", "Format" and "Solver log". Their fields are in index.html.
import type { DiagnosisReport } from "../dea/diagnose.ts";
import type { Selection } from "../dea/jobs.ts";
import { describeRestrictions } from "../dea/restrictions.ts";
import type { Dataset, Distance, ModelSpec, Orientation, ReturnsToScale, Structure, WeightsRestrictions } from "../dea/types.ts";
import { defaultFormat, type Format } from "./format.ts";
import { save } from "./panel.ts";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Shows a dialog. Resolves to true if it was confirmed, false if it was cancelled. */
function ask(dialog: HTMLDialogElement): Promise<boolean> {
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve =>
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true }));
}

/** Access to the fields of a form by name. */
class Fields {
  private readonly form: HTMLFormElement;
  constructor(form: HTMLFormElement) { this.form = form; }

  private inputs(name: string): HTMLInputElement[] {
    return [...this.form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)];
  }
  choice<T extends string>(name: string): T {
    return this.inputs(name).find(input => input.checked)!.value as T;
  }
  choose(name: string, value: string): void {
    for (const input of this.inputs(name)) input.checked = input.value === value;
  }
  /** Enables or disables a group of options, or only one of them. */
  enable(name: string, enabled: boolean, value?: string): void {
    for (const input of this.inputs(name)) if (value === undefined || input.value === value) input.disabled = !enabled;
  }
  /** False for options that are switched off, even if they are still ticked. */
  isOn(name: string): boolean {
    const [input] = this.inputs(name);
    return input.checked && !input.disabled;
  }
  number(name: string): number { return this.inputs(name)[0].valueAsNumber; }
  setNumber(name: string, value: number): void { this.inputs(name)[0].valueAsNumber = value; }
}

export interface RunChoice {
  spec: ModelSpec;
  selection: Selection;
}

export class RunDialog {
  private readonly dialog = byId<HTMLDialogElement>("run-dialog");
  private readonly fields = new Fields(byId<HTMLFormElement>("run-form"));
  private readonly evaluation = byId<HTMLSelectElement>("evaluation");
  private readonly technology = byId<HTMLSelectElement>("technology");
  private restrictions: WeightsRestrictions | null = null;

  constructor() {
    this.dialog.addEventListener("change", () => this.update());
    for (const button of this.dialog.querySelectorAll<HTMLButtonElement>("button[data-list]"))
      button.addEventListener("click", () => selectAll(byId<HTMLSelectElement>(button.dataset.list!), button.value === "all"));
    this.update();
  }

  setData(data: Dataset): void {
    for (const list of [this.evaluation, this.technology]) {
      list.replaceChildren(...data.dmuNames.map((name, j) => new Option(name, String(j), true, true)));
    }
    this.fields.choose("mode", "manual");
    this.update();
  }

  /** As in EMS 1.3, loading restrictions switches them on. */
  setRestrictions(restrictions: WeightsRestrictions | null): void {
    this.restrictions = restrictions;
    byId<HTMLInputElement>("restrict-weights").checked = restrictions !== null;
    this.update();
  }

  async show(): Promise<RunChoice | null> {
    return await ask(this.dialog) ? this.choice() : null;
  }

  private choice(): RunChoice {
    const { fields } = this;
    const mode = fields.choice<Selection["mode"]>("mode");
    const periods = fields.number("periods");
    const selected = (list: HTMLSelectElement) => Array.from(list.selectedOptions, option => Number(option.value));
    return {
      spec: {
        structure: fields.choice<Structure>("structure"),
        returnsToScale: fields.choice<ReturnsToScale>("returnsToScale"),
        distance: fields.choice<Distance>("distance"),
        orientation: fields.choice<Orientation>("orientation"),
        superefficiency: fields.isOn("superefficiency"),
        restrictWeights: fields.isOn("restrictWeights"),
      },
      selection: mode === "manual"
        ? { mode, evaluation: selected(this.evaluation), technology: selected(this.technology) }
        : mode === "window" ? { mode, periods, width: fields.number("width") } : { mode, periods },
    };
  }

  /** Switches off what does not go together. */
  private update(): void {
    const { fields } = this;
    const nonconvex = fields.choice("structure") === "nonconvex";
    fields.enable("returnsToScale", !nonconvex);
    fields.enable("distance", !nonconvex, "MINAVG");
    if (nonconvex && fields.choice("distance") === "MINAVG") fields.choose("distance", "RAD");
    fields.enable("superefficiency", fields.choice("distance") === "RAD");
    fields.enable("restrictWeights", this.restrictions !== null && !nonconvex);
    byId("restrictions-source").textContent = `(${describeRestrictions(this.restrictions)})`;

    const mode = fields.choice("mode");
    fields.enable("periods", mode !== "manual");
    fields.enable("width", mode === "window");
    for (const element of this.dialog.querySelectorAll<HTMLSelectElement | HTMLButtonElement>("#evaluation, #technology, button[data-list]"))
      element.disabled = mode !== "manual";
  }
}

function selectAll(list: HTMLSelectElement, selected: boolean): void {
  for (const option of list.options) option.selected = selected;
}

export class FormatDialog {
  private readonly dialog = byId<HTMLDialogElement>("format-dialog");
  private readonly fields = new Fields(byId<HTMLFormElement>("format-form"));
  format: Format = defaultFormat;

  /** Resolves to true if the format was changed. */
  async show(): Promise<boolean> {
    const { fields, format } = this;
    const decimals = ["score", "weights", "intensities", "slacks"] as const;
    for (const name of decimals) fields.setNumber(name, format[name]);
    fields.choose("weightsAs", format.weightsAs);
    if (!(await ask(this.dialog))) return false;
    this.format = {
      score: fields.number("score"),
      weights: fields.number("weights"),
      intensities: fields.number("intensities"),
      slacks: fields.number("slacks"),
      weightsAs: fields.choice("weightsAs"),
    };
    return true;
  }
}

export function showDiagnosis({ title, log, lps }: DiagnosisReport): void {
  byId("diagnosis-title").textContent = `Solver log: ${title}`;
  byId("diagnosis-log").textContent = log;
  const saveButton = (label: string, content: string, fileName: string) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => save(document, new Blob([content], { type: "text/plain" }), fileName));
    return button;
  };
  byId("diagnosis-files").replaceChildren(
    saveButton("Save log", log, `${title}.log`),
    ...lps.map((lp, k) => {
      const number = lps.length > 1 ? ` ${k + 1}` : "";
      return saveButton(`Save LP${number}`, lp, `${title}${number}.lp`);
    }));
  byId<HTMLDialogElement>("diagnosis-dialog").showModal();
}
