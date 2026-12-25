// Computes DMUs in the background, so that the user interface stays responsive.
import loadHighs, { type Highs, type InitOptions } from "highs";
import { diagnose, type DiagnosisReport } from "./diagnose.ts";
import { createEvaluator, type Evaluator } from "./evaluator.ts";
import type { Dataset, DmuResult, Job, ModelSpec, WeightsRestrictions } from "./types.ts";

export interface StartMessage {
  type: "start";
  wasmBinary: ArrayBuffer;
  spec: ModelSpec;
  data: Dataset;
  restrictions: WeightsRestrictions | null;
  jobs: Job[];
}
/** Evaluates part of the evaluation list of a job. */
export interface EvaluateMessage {
  type: "evaluate";
  job: number;
  from: number;
  to: number;
}
/** Evaluates one DMU of a job again with logging. */
export interface DiagnoseMessage {
  type: "diagnose";
  job: number;
  dmu: number;
}
export type WorkerReply =
  | { type: "ready" }
  | { type: "results"; job: number; from: number; results: DmuResult[] }
  | { type: "diagnosis"; report: DiagnosisReport }
  | { type: "error"; message: string };

let highs: Highs;
let setup: StartMessage;
let current: { job: number; evaluator: Evaluator } | null = null;

/**
 * highs 1.16.1 documents the options wasmBinary and wasmModule but ignores them, and its
 * other way, a blob address, fails in Safari when the page is opened from disk. The hook
 * instantiateWasm of Emscripten, with which highs is built, needs no address.
 */
async function loadSolver(wasmBinary: ArrayBuffer): Promise<Highs> {
  const module = await WebAssembly.compile(wasmBinary);
  const options = {
    instantiateWasm: (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance) => void) =>
      receive(new WebAssembly.Instance(module, imports)),
  };
  return loadHighs(options as InitOptions);
}

async function handle(message: StartMessage | EvaluateMessage | DiagnoseMessage): Promise<WorkerReply> {
  if (message.type === "start") {
    setup = message;
    highs = await loadSolver(message.wasmBinary);
    return { type: "ready" };
  }
  const job = setup.jobs[message.job];
  if (message.type === "diagnose")
    return { type: "diagnosis", report: diagnose(highs, setup.spec, setup.data, setup.restrictions, job, message.dmu) };
  if (current?.job !== message.job)
    current = { job: message.job, evaluator: createEvaluator(highs, setup.spec, setup.data, setup.restrictions, job) };
  const { evaluator } = current;
  const results = job.evaluation.slice(message.from, message.to).map(o => evaluator.evaluate(o));
  return { type: "results", job: message.job, from: message.from, results };
}

self.onmessage = async (event: MessageEvent<StartMessage | EvaluateMessage | DiagnoseMessage>) => {
  let reply: WorkerReply;
  try {
    reply = await handle(event.data);
  } catch (error) {
    reply = { type: "error", message: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
};
