import exampleFile from "embedded:example.xlsx";
import highsWasm from "embedded:highs.wasm.gz";
import workerSource from "embedded:worker";
import { isTextFile, readCells, readRequiredCells } from "./data/readFile.ts";
import { negativeColumns, parseData, parseWeights } from "./data/tables.ts";
import { planJobs, resultTitle } from "./dea/jobs.ts";
import { linkedRestrictionsNotice } from "./dea/restrictions.ts";
import { runDiagnosis, runJobs, type Run, type WorkerOptions } from "./dea/run.ts";
import type { Dataset, DmuResult, Status, WeightsRestrictions } from "./dea/types.ts";
import { FormatDialog, RunDialog, showDiagnosis, type RunChoice } from "./ui/dialogs.ts";
import { formatNumber } from "./ui/format.ts";
import { dataTable, resultTable } from "./ui/resultTable.ts";
import { Tabs } from "./ui/tabs.ts";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const progress = byId<HTMLProgressElement>("progress");
const message = byId("message");
const commands = ["load-data", "load-weights", "run", "format"].map(id => byId<HTMLButtonElement>(id));
const [loadDataButton, loadWeightsButton, runButton, formatButton] = commands;
const cancelButton = byId<HTMLButtonElement>("cancel");

const runDialog = new RunDialog();
const formatDialog = new FormatDialog();
const tabs = new Tabs(() => showMessage("The browser blocked the window. Please allow pop-ups for this page.", "error"));

let data: Dataset | null = null;
let restrictions: WeightsRestrictions | null = null;
let running: AbortController | null = null;

// ---------- Solver ----------

const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));

const highsBinary: Promise<ArrayBuffer> = (async () => {
  const unzipped = new Blob([highsWasm]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(unzipped).arrayBuffer();
})();
highsBinary.catch(error => showMessage(`The solver could not be loaded: ${error.message}`, "error"));

// ---------- Loading files ----------

function loadData(bytes: Uint8Array, name: string): void {
  const loaded = parseData(readRequiredCells(bytes, name, "Data"), name);
  data = loaded;
  restrictions = null;

  const size = `${loaded.dmuNames.length} DMUs, ${loaded.inputs.length} inputs, ${loaded.outputs.length} outputs`;
  const negative = negativeColumns(loaded);
  const warning = negative.length === 0 ? "" : `Warning: negative values in ${negative.map(column => `"${column}"`).join(", ")}.`
    + " EMS will calculate with them, but the interpretation of the results may change.";
  tabs.closeAll();
  tabs.add("Data", formatDialog.format, () => ({ title: name, summary: size, ...dataTable(loaded) }), false);
  runDialog.setData(loaded);
  runDialog.setRestrictions(null);
  showMessage(`${name}: ${size}.`, "", warning);
  updateCommands();

  // An Excel file may bring its weights restrictions along.
  if (!isTextFile(name) && readCells(bytes, name, "Weights")) {
    try {
      const opened = loadWeights(bytes, name, loaded);
      showMessage(`${name}: ${size}, ${opened.rowNames.length} weights restrictions.`, "", warning, linkedRestrictionsNotice(opened));
    } catch (error) {
      showMessage(`${name}: ${size}. The weights restrictions were not opened. ${(error as Error).message}`, "error", warning);
    }
  }
}

function loadWeights(bytes: Uint8Array, name: string, dataset: Dataset): WeightsRestrictions {
  const opened = parseWeights(readRequiredCells(bytes, name, "Weights"), name, dataset);
  restrictions = opened;
  runDialog.setRestrictions(opened);
  showMessage(`${name}: ${opened.rowNames.length} weights restrictions.`, "", linkedRestrictionsNotice(opened));
  return opened;
}

async function loadFile(file: File | undefined, load: (bytes: Uint8Array, name: string) => void): Promise<void> {
  if (!file || running) return;
  try {
    load(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (error) {
    const kept = load === loadData || !restrictions ? "" : ` The restrictions from ${restrictions.name} stay in use.`;
    showMessage(`${file.name} was not opened. ${(error as Error).message}${kept}`, "error");
  }
}

function connectFileInput(button: HTMLButtonElement, input: HTMLInputElement, load: (bytes: Uint8Array, name: string) => void): void {
  button.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    await loadFile(input.files?.[0], load);
    input.value = ""; // allows loading the same file again after it was edited
  });
}
connectFileInput(loadDataButton, byId<HTMLInputElement>("data-file"), loadData);
connectFileInput(loadWeightsButton, byId<HTMLInputElement>("weights-file"), (bytes, name) => loadWeights(bytes, name, data!));
// The start page and the help offer the example.
for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-example]"))
  button.addEventListener("click", () => {
    if (running) return;
    byId<HTMLDialogElement>("help-dialog").close();
    loadData(exampleFile, "example.xlsx");
  });

document.addEventListener("dragover", event => event.preventDefault());
document.addEventListener("drop", event => {
  event.preventDefault();
  void loadFile(event.dataTransfer?.files[0], loadData);
});

// ---------- Running models ----------

/** Runs a task in background workers. Meanwhile most commands are switched off, but it can be cancelled. */
async function compute(task: (options: WorkerOptions) => Promise<void>): Promise<void> {
  running = new AbortController();
  updateCommands();
  try {
    await task({ createWorker: () => new Worker(workerUrl), wasmBinary: await highsBinary, signal: running.signal });
  } catch (error) {
    const cancelled = running.signal.aborted;
    showMessage(cancelled ? "The computation was cancelled." : `The model was not computed. ${(error as Error).message}`, cancelled ? "" : "error");
  } finally {
    running = null;
    updateCommands();
  }
}

const run = (dataset: Dataset, { spec, selection }: RunChoice) =>
  compute(async options => {
    const used = spec.restrictWeights ? restrictions : null;
    const jobs = planJobs(selection, dataset.dmuNames.length);
    const run: Run = { spec, data: dataset, restrictions: used, jobs };
    const begin = performance.now();
    const results = await runJobs(run, {
      ...options,
      onProgress(done, total) {
        progress.value = done / total;
        showMessage(`${done} of ${total} DMUs computed`);
      },
    });
    const note = negativeColumns(dataset).length > 0 ? " · The data contain negative values" : "";
    const seconds = formatNumber((performance.now() - begin) / 1000, 1);

    jobs.forEach((job, k) => {
      const title = resultTitle(dataset, spec, used, job);
      tabs.add(title.slice(dataset.name.length + 1), formatDialog.format, format => ({
        title, summary: summarize(results[k]) + note, ...resultTable(dataset, spec, job, results[k], format),
        diagnose: spec.structure === "convex" ? dmu => diagnose(run, k, dmu) : undefined,
      }), true);
    });
    const noScores = results.flat().every(result => result.status === "undefined");
    const hint = used && noScores ? "The weights restrictions probably contradict each other." : "";
    const what = jobs.length === 1 ? summarize(results[0]) : `${jobs.length} results${failures(results.flat())}`;
    showMessage(`${resultTitle(dataset, spec, used, { ...jobs[0], label: "" })}: ${what}, computed in ${seconds} s`, "", hint);
  });

async function diagnose(run: Run, job: number, dmu: number): Promise<void> {
  if (running) return;
  const name = run.data.dmuNames[dmu];
  showMessage(`Computing ${name} again for the solver log …`);
  await compute(async options => {
    showDiagnosis(await runDiagnosis(run, job, dmu, options));
    showMessage(`${name} was computed again for the solver log.`);
  });
}

const count = (results: DmuResult[], status: Status) => results.filter(r => r.status === status).length;

function summarize(results: DmuResult[]): string {
  const undefinedCount = count(results, "undefined");
  return `${count(results, "efficient")} of ${results.length} DMUs efficient`
    + (undefinedCount ? `, ${undefinedCount} without a score` : "") + failures(results);
}

function failures(results: DmuResult[]): string {
  const failed = count(results, "solver failed");
  return failed ? `, solver failures: ${failed}` : "";
}

async function chooseAndRun(): Promise<void> {
  const choice = await runDialog.show();
  if (choice && data && !running) await run(data, choice);
}
runButton.addEventListener("click", chooseAndRun);
cancelButton.addEventListener("click", () => running?.abort());
formatButton.addEventListener("click", async () => {
  if (await formatDialog.show()) tabs.reformat(formatDialog.format);
});
byId("help").addEventListener("click", () => byId<HTMLDialogElement>("help-dialog").showModal());
byId("about").addEventListener("click", () => byId<HTMLDialogElement>("about-dialog").showModal());

// Shortcuts of EMS 1.3, except Ctrl+W and Ctrl+F, which belong to the browser.
document.addEventListener("keydown", event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || document.querySelector("dialog[open]")) return;
  const button = { o: loadDataButton, m: runButton }[event.key.toLowerCase()];
  if (!button) return;
  event.preventDefault();
  button.click();
});

// ---------- State of the page ----------

function updateCommands(): void {
  for (const button of commands) button.disabled = running !== null;
  if (!data) for (const button of [loadWeightsButton, runButton]) button.disabled = true;
  cancelButton.hidden = progress.hidden = running === null;
  progress.value = 0;
}

/** Shows a message. Warnings that are not empty follow, each on a line of its own. */
function showMessage(text: string, kind: "" | "error" = "", ...warnings: string[]): void {
  const line = (content: string, className: string) => {
    const element = document.createElement("p");
    element.textContent = content;
    element.className = className;
    return element;
  };
  const given = warnings.filter(warning => warning !== "");
  message.replaceChildren(line(text, kind), ...given.map(warning => line(warning, "warning")));
}

updateCommands();
