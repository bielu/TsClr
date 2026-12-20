/**
 * Async/await desugaring.
 *
 * For MVP, async functions are desugared to Promise-returning functions.
 * `await expr` becomes `expr` (synchronous unwrap via Promise.then).
 *
 * This works because our Promise implementation resolves synchronously.
 * True async (I/O, timers) requires an event loop — future work.
 *
 * async function f(x) { const y = await g(x); return y + 1; }
 * → function f(x) { return new Promise((resolve) => { const y = g(x); resolve(y + 1); }); }
 *
 * For the simple case where await is used on already-resolved values,
 * we just strip the await and wrap the return in Promise.resolve().
 */

import * as ts from "../../syntax";
import type { IRStatement, IRExpression } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

// Handled at expression level — see expressions/async.ts
