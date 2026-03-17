/**
 * Generator lowering: desugar function* to a state-machine-like object.
 *
 * function* count() { yield 1; yield 2; yield 3; }
 *
 * → function count() {
 *     const $yields = [1, 2, 3];
 *     let $index = 0;
 *     return {
 *       next() {
 *         if ($index < $yields.length) {
 *           return { value: $yields[$index++], done: false };
 *         }
 *         return { value: undefined, done: true };
 *       }
 *     };
 *   }
 *
 * This is a simplified MVP — it collects all yield values upfront.
 * Full coroutine-style generators need C# state machine codegen.
 */

// Generator functions are handled by transforming the IR:
// 1. Collect all yield expressions from the body
// 2. Replace the body with an iterator-returning function
//
// This is done in the function lowerer when isGenerator is true.
