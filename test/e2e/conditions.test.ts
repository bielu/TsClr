import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A condition is compiled to a bool, without making a JSValue of every comparison and not in between
const source = `
const log = (...a: any[]) => console.log(a.map((x) => JSON.stringify(x) ?? "undefined").join(" "));
const values: any[] = [undefined, null, 0, -0, NaN, 1, "", "0", "a", false, true, {}, [], 0n, 2n];
const bits = (f: (x: any, y: any) => boolean) => values.map((x) => values.map((y) => (f(x, y) ? 1 : 0)).join("")).join(" ");
// Every way to compare, as a condition and as a value
log(bits((x, y) => { if (x === y) return true; return false; })); log(bits((x, y) => { if (x !== y) return true; else return false; })); log(bits((x, y) => { if (x == y) return true; return false; })); log(bits((x, y) => (x != y ? true : false)));
log(bits((x, y) => { if (!(x === y) && !!x) return true; return false; })); log(bits((x, y) => ((x || y) && !(x && y) ? true : false))); log(bits((x, y) => { if (!x || (y && x !== y)) return true; return false; })); log(bits((x, y) => ((x ?? y) ? true : false)));
log(values.map((x) => [x === null || x === void 0, x == null, !x, !!x, x !== null && typeof x === "object", x?.length === 0])); log(values.map((x) => (x === null || x === void 0 ? "none" : x ? "yes" : "no")));
// What the logical operators give, and what they evaluate
const order: string[] = []; const at = <T>(name: string, value: T): T => { order.push(name); return value; };
log(at("a", 0) || at("b", "") || at("c", null), at("d", 1) && at("e", "x") && at("f", 0), at("g", null) ?? at("h", false) ?? at("i", 1)); log(order.splice(0).join(""));
at("a", 0) || at("b", 1) || at("c", 2); at("d", 1) && at("e", 0) && at("f", 1); (at("g", 1) && at("h", 0)) || at("i", 1); at("j", null) ?? at("k", 1); !at("l", 0) && (at("m", 1) || at("n", 1)); at("o", 1) ? at("p", 1) : at("q", 1); log(order.splice(0).join(""));
if (at("a", 1) === at("b", 1) && (at("c", 0) || !at("d", 0)) && !(at("e", 1) && at("f", 0))) log("yes", order.splice(0).join("")); let set: any; if ((set = at("g", 5)) !== null && set !== void 0 && set > 4) log(set); (set = null) || (set = "filled"); log(set); set && (set = { n: 1 }); set.n && set.n++; set.n &&= set.n + 1; log(set);
// Loops, with conditions of each kind
let n = 0; while (n !== 5 && !(n > 10)) n++; do { n--; } while (n && n != 2); log(n); for (let i: any = 0, s = ""; i !== 3 || !log(s); i++) { s += i; if (i == "1") continue; if (s === "0123") break; }
let node: any = { next: { next: { next: null } } }, depth = 0; for (; node !== null; node = node.next) depth++; log(depth);

const f = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1); log(f(1, 2), f(2, 1), f(NaN, NaN), f(0, -0)); function fib(x: number): number { if (x <= 1 && x !== -1) return x; return fib(x - 1) + fib(x - 2); } log(fib(10));
// Numbers as they are written
log([0, 1, -1, 127, 128, -128, -129, 32768, 2147483647, 2147483648, -2147483648, -2147483649, 4294967296, 0.5, 1e21, 1e-7, 0x10, 9007199254740991]); log(Object.is(-0, 0), 1 / -0, 1 / 0, 5 / 2, 7 % 3, 1 << 31, 2 ** 31, (2147483647 as any) + 1, void 0, void at("z", 1), order);
(async () => { if ((await at("a", 0)) || !(await at("b", 0))) log("async", order); (await at("c", 1)) && (await at("d", 0)) && at("e", 1); log(order); })();
`;
// What Node prints
const expected = `
"100000000000000 010000000000000 001100000000000 001100000000000 000000000000000 000001000000000 000000100000000 000000010000000 000000001000000 000000000100000 000000000010000 000000000001000 000000000000100 000000000000010 000000000000001"
"011111111111111 101111111111111 110011111111111 110011111111111 111111111111111 111110111111111 111111011111111 111111101111111 111111110111111 111111111011111 111111111101111 111111111110111 111111111111011 111111111111101 111111111111110"
"110000000000000 110000000000000 001100110100110 001100110100110 000000000000000 000001000010000 001100100100110 001100010100010 000000001000000 001100110100110 000001000010000 000000000001000 001100100100110 001100110100110 000000000000001"
"001111111111111 001111111111111 110011001011001 110011001011001 111111111111111 111110111101111 110011011011001 110011101011101 111111110111111 110011001011001 111110111101111 111111111110111 110011011011001 110011001011001 111111111111110"
"000000000000000 000000000000000 000000000000000 000000000000000 000000000000000 111110111111111 000000000000000 111111101111111 111111110111111 000000000000000 111111111101111 111111111110111 111111111111011 000000000000000 111111111111110"
"000001011011101 000001011011101 000001011011101 000001011011101 000001011011101 111110100100010 000001011011101 111110100100010 111110100100010 000001011011101 111110100100010 111110100100010 111110100100010 000001011011101 111110100100010"
"111111111111111 111111111111111 111111111111111 111111111111111 111111111111111 000000011011101 111111111111111 000001001011101 000001010011101 111111111111111 000001011001101 000001011010101 000001011011001 111111111111111 000001011011100"
"000001011011101 000001011011101 000000000000000 000000000000000 000000000000000 111111111111111 000000000000000 111111111111111 111111111111111 000000000000000 111111111111111 111111111111111 111111111111111 000000000000000 111111111111111"
[[true,true,true,false,false,false],[true,true,true,false,false,false],[false,false,true,false,false,false],[false,false,true,false,false,false],[false,false,true,false,false,false],[false,false,false,true,false,false],[false,false,true,false,false,true],[false,false,false,true,false,false],[false,false,false,true,false,false],[false,false,true,false,false,false],[false,false,false,true,false,false],[false,false,false,true,true,false],[false,false,false,true,true,true],[false,false,true,false,false,false],[false,false,false,true,false,false]]
["none","none","no","no","no","yes","no","yes","yes","no","yes","yes","yes","no","yes"]
null 0 false
"abcdefgh"
"abdeghijklmop"
"yes" "abcdef"
5
"filled"
{"n":3}
2
"012"
3
-1 1 1 0
55
[0,1,-1,127,128,-128,-129,32768,2147483647,2147483648,-2147483648,-2147483649,4294967296,0.5,1e+21,1e-7,16,9007199254740991]
false null null 2.5 1 -2147483648 2147483648 2147483648 undefined undefined ["g","z"]
"async" ["g","z","a","b"]
["g","z","a","b","c","d"]
`.trim();

describe("conditions, loops and short circuits", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`decide and evaluate as in Node${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
