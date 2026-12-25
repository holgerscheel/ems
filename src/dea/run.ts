// Distributes the DMUs over several background workers and collects the results.
import type { DiagnosisReport } from "./diagnose.ts";
import type { Dataset, DmuResult, Job, ModelSpec, WeightsRestrictions } from "./types.ts";
import type { DiagnoseMessage, EvaluateMessage, StartMessage, WorkerReply } from "./worker.ts";

const MAX_WORKERS = 8;
/** Number of DMUs a worker computes in one go. The progress advances after each batch. */
const BATCH = 20;

export interface Run {
  spec: ModelSpec;
  data: Dataset;
  restrictions: WeightsRestrictions | null;
  jobs: Job[];
}

export interface WorkerOptions {
  createWorker(): Worker;
  wasmBinary: ArrayBuffer;
  signal: AbortSignal;
}

export interface RunOptions extends WorkerOptions {
  onProgress(done: number, total: number): void;
}

/** Returns one list of results per job, in the order of its evaluation list. */
export async function runJobs(run: Run, options: RunOptions): Promise<DmuResult[][]> {
  const batches: EvaluateMessage[] = run.jobs.flatMap((job, index) =>
    Array.from({ length: Math.ceil(job.evaluation.length / BATCH) }, (_, k) => ({
      type: "evaluate" as const, job: index, from: k * BATCH, to: (k + 1) * BATCH,
    })));
  const total = run.jobs.reduce((sum, job) => sum + job.evaluation.length, 0);
  const results = run.jobs.map(job => new Array<DmuResult>(job.evaluation.length));
  const workerCount = Math.min(MAX_WORKERS, navigator.hardwareConcurrency || 2, batches.length);
  const workers = Array.from({ length: workerCount }, options.createWorker);
  let next = 0;
  let done = 0;

  /** Next batch for a worker that has finished its last one */
  const nextBatch = (reply: WorkerReply) => {
    if (reply.type === "results") {
      reply.results.forEach((result, k) => { results[reply.job][reply.from + k] = result; });
      done += reply.results.length;
      options.onProgress(done, total);
    }
    return batches[next++];
  };

  try {
    await Promise.all(workers.map(worker => converse(worker, run, options, nextBatch)));
    return results;
  } finally {
    for (const worker of workers) worker.terminate();
  }
}

/** Evaluates one DMU of a job again and reports how the solver proceeds. */
export async function runDiagnosis(run: Run, job: number, dmu: number, options: WorkerOptions): Promise<DiagnosisReport> {
  const worker = options.createWorker();
  let report: DiagnosisReport | undefined;
  try {
    await converse(worker, run, options, reply => {
      if (reply.type === "diagnosis") report = reply.report;
      return report ? undefined : { type: "diagnose", job, dmu };
    });
    return report!;
  } finally {
    worker.terminate();
  }
}

/** Starts a worker and answers each of its replies with the next task, until there is none left. */
function converse(
  worker: Worker, run: Run, { wasmBinary, signal }: WorkerOptions,
  nextTask: (reply: WorkerReply) => EvaluateMessage | DiagnoseMessage | undefined,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const send = (message: StartMessage | EvaluateMessage | DiagnoseMessage) => worker.postMessage(message);
    signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")));
    worker.onerror = event => reject(new Error(event.message || "A background worker could not start."));
    worker.onmessage = ({ data: reply }: MessageEvent<WorkerReply>) => {
      if (reply.type === "error") return reject(new Error(reply.message));
      const task = nextTask(reply);
      if (task) send(task);
      else resolve();
    };
    send({ type: "start", wasmBinary, ...run });
  });
}
