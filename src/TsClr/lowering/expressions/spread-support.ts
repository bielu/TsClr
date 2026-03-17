/**
 * Handles spread in array and object literals.
 * Spread in array: [...a, ...b, 5] → runtime concat
 * Spread in object: {...base, c: 3} → runtime assign
 */

// This is handled in the emitter via $runtime_spread markers.
// The lowering already produces IRSpread nodes — the emitter needs to handle them.
// See collections.ts for the lowerer that produces these.
