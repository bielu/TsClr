/** A worker thread of lower-all.ts */

import { workerData } from "node:worker_threads";
import { rewriteNext } from "./lower-all";

const { files, counters, port } = workerData;
rewriteNext(files, counters, (i, text) => port.postMessage({ i, text }));
