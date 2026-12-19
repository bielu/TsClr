import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// value.constructor.name says what a value is; LangGraph's checkpoints store it
const source = `
const g: any = globalThis; const made: Record<string, any> = { Set: new Set(), Map: new Map(), WeakMap: new WeakMap(), WeakSet: new WeakSet(), Date: new Date(0), RegExp: /a/, Promise: Promise.resolve(), Array: [], Object: {}, Function: () => 1, Error: new Error(), TypeError: new TypeError(), RangeError: new RangeError(), Uint8Array: new Uint8Array(1), Float64Array: new Float64Array(1), BigInt64Array: new BigInt64Array(1), ArrayBuffer: new ArrayBuffer(1), DataView: new DataView(new ArrayBuffer(1)), URL: new URL("http://a"), URLSearchParams: new URLSearchParams(), Headers: new Headers(), Response: new Response(), Request: new Request("http://a"), AbortController: new AbortController(), AbortSignal: new AbortController().signal, ReadableStream: new ReadableStream(), WritableStream: new WritableStream(), TransformStream: new TransformStream(), TextEncoder: new TextEncoder(), TextDecoder: new TextDecoder(), EventTarget: new EventTarget(), Event: new Event("x"), AggregateError: new AggregateError([]), Blob: new Blob([]), FormData: new FormData(), String: "s", Number: 1, Boolean: true, BigInt: 1n };
for (const [name, value] of Object.entries(made)) { const c = value.constructor; console.log(name, c === g[name], c?.name, Object.prototype.hasOwnProperty.call(g[name].prototype, "constructor"), typeof value === "object" && value !== null ? Object.keys(value).length : "-"); }
class S2 extends Set<number> {} class M2 extends Map<string, number> {} console.log(new S2().constructor.name, new M2().constructor.name, new (new Set([1]).constructor as any)([1, 2]).size);
`;
const expected = `
Set true Set true 0
Map true Map true 0
WeakMap true WeakMap true 0
WeakSet true WeakSet true 0
Date true Date true 0
RegExp true RegExp true 0
Promise true Promise true 0
Array true Array true 0
Object true Object true 0
Function true Function true -
Error true Error true 0
TypeError true TypeError true 0
RangeError true RangeError true 0
Uint8Array true Uint8Array true 1
Float64Array true Float64Array true 1
BigInt64Array true BigInt64Array true 1
ArrayBuffer true ArrayBuffer true 0
DataView true DataView true 0
URL true URL true 0
URLSearchParams true URLSearchParams true 0
Headers true Headers true 0
Response true Response true 0
Request true Request true 0
AbortController true AbortController true 0
AbortSignal true AbortSignal true 0
ReadableStream true ReadableStream true 0
WritableStream true WritableStream true 0
TransformStream true TransformStream true 0
TextEncoder true TextEncoder true 0
TextDecoder true TextDecoder true 0
EventTarget true EventTarget true 0
Event true Event true 0
AggregateError true AggregateError true 0
Blob true Blob true 0
FormData true FormData true 0
String true String true -
Number true Number true -
Boolean true Boolean true -
BigInt true BigInt true -
S2 M2 2
`.trim();

describe("the prototype of a built-in", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`has its constructor${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
