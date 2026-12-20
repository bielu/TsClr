/**
 * lowerAsync for all files of a compile. Babel is slow, so where many files are not in the cache worker threads help with them.
 * Each file is rewritten on its own, so the result does not depend on who did it.
 */

import * as os from "node:os";
import * as path from "node:path";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";
import { neededRewrite, rewrite, rewriteInputs, type Rewrite } from "./lower-async";
import { cacheEntry } from "./text-cache";

/** More gain nothing: each has to load Babel first */
const MAX_WORKERS = 3;
/** With fewer files than this a worker is not ready before the work is done */
const FILES_FOR_WORKERS = 40;
/** How long to wait for a worker that does not answer, before its file is rewritten here */
const PATIENCE_MS = 30_000;

/** Replaces the texts of the files that need it */
export function lowerAll(texts: Map<string, string>): void {
  const open: { file: Rewrite; entry: ReturnType<typeof cacheEntry> }[] = [];
  for (const [fileName, source] of texts) {
    const file = orFail(fileName, () => neededRewrite(fileName, source));
    if (!file) continue;
    const entry = cacheEntry(rewriteInputs(file));
    const kept = entry.read();
    if (kept === undefined) open.push({ file, entry });
    else texts.set(fileName, kept);
  }

  const done = open.length < FILES_FOR_WORKERS ? [] : rewriteTogether(open.map(({ file }) => file));
  open.forEach(({ file, entry }, i) => {
    const text = done[i] ?? orFail(file.fileName, () => rewrite(file));
    entry.write(text);
    texts.set(file.fileName, text);
  });
}

function orFail<T>(fileName: string, work: () => T): T {
  try {
    return work();
  } catch (err: any) {
    // Without the rewrite an await would block the thread, so there is no output worth having
    throw new Error(`${fileName}: async lowering failed: ${err.message}`, { cause: err });
  }
}

/** What worker threads and this one make of the files. One that failed is missing, and fails again where the caller does it. */
function rewriteTogether(files: Rewrite[]): (string | undefined)[] {
  const counters = new Int32Array(new SharedArrayBuffer(8)); // the next file to take, and how many are finished
  const results: (string | undefined)[] = [];
  const workers = Array.from({ length: Math.min(MAX_WORKERS, os.availableParallelism() - 1) }, () => {
    const { port1, port2 } = new MessageChannel();
    const worker = new Worker(path.join(__dirname, `rewrite-worker${path.extname(__filename)}`), {
      workerData: { files, counters, port: port2 }, transferList: [port2],
    });
    worker.on("error", () => {}); // its files are done by the caller
    return { worker, port: port1 };
  });

  rewriteNext(files, counters, (i, text) => { results[i] = text; });
  // This thread has to wait here: compile() returns its result and not a promise
  for (let finished; (finished = Atomics.load(counters, 1)) < files.length;) {
    if (Atomics.wait(counters, 1, finished, PATIENCE_MS) === "timed-out") break;
  }
  for (const { worker, port } of workers) {
    for (let answer; (answer = receiveMessageOnPort(port));) results[answer.message.i] = answer.message.text;
    port.close();
    void worker.terminate();
  }
  return results;
}

/** Takes one file after another until there are none left */
export function rewriteNext(files: Rewrite[], counters: Int32Array, finish: (i: number, text: string | undefined) => void): void {
  for (let i; (i = Atomics.add(counters, 0, 1)) < files.length;) {
    let text: string | undefined;
    try {
      text = rewrite(files[i]);
    } catch { /* see rewriteTogether */ }
    finish(i, text);
    Atomics.add(counters, 1, 1);
    Atomics.notify(counters, 1);
  }
}
