// TsClr Performance Benchmark
// Runs under both Node.js and TsClr (.NET CLR)
// Usage:
//   Node:  npx ts-node performance/benchmark.ts
//   CLR:   npx ts-node src/cli/index.ts build performance/benchmark.ts && dotnet .out/bin/Debug/net10.0/benchmark.dll

// === Benchmark 1: Prime sieve ===

function sieveOfEratosthenes(limit: number): number {
  const sieve: boolean[] = [];
  for (let i = 0; i <= limit; i++) {
    sieve.push(true);
  }
  sieve[0] = false;
  sieve[1] = false;

  for (let i = 2; i * i <= limit; i++) {
    if (sieve[i]) {
      for (let j = i * i; j <= limit; j = j + i) {
        sieve[j] = false;
      }
    }
  }

  let count = 0;
  for (let i = 0; i <= limit; i++) {
    if (sieve[i]) count = count + 1;
  }
  return count;
}

// === Benchmark 2: Fibonacci (recursive, stresses function calls) ===

function fibonacci(n: number): number {
  if (n <= 1) return n;
  return fibonacci(n - 1) + fibonacci(n - 2);
}

// === Benchmark 3: String operations ===

function stringBench(iterations: number): number {
  let result = "";
  for (let i = 0; i < iterations; i++) {
    result = result + "x";
  }
  return result.length;
}

// === Benchmark 4: Array map/filter/reduce chain ===

function arrayBench(size: number): number {
  const arr: number[] = [];
  for (let i = 0; i < size; i++) {
    arr.push(i);
  }

  const result = arr
    .filter((x) => x % 2 === 0)
    .map((x) => x * x)
    .reduce((sum, x) => sum + x, 0);

  return result;
}

// === Benchmark 5: Object creation and property access ===

function objectBench(iterations: number): number {
  let sum = 0;
  for (let i = 0; i < iterations; i++) {
    const obj = { x: i, y: i * 2, z: i * 3 };
    sum = sum + obj.x + obj.y + obj.z;
  }
  return sum;
}

// === Runner ===

function time(name: string, fn: () => unknown): void {
  const start = Date.now();
  const result = fn();
  const elapsed = Date.now() - start;
  console.log(name + ": " + elapsed + "ms (result: " + result + ")");
}

console.log("=== TsClr Performance Benchmark ===");
console.log("");

time("Prime sieve (100,000)       ", () => sieveOfEratosthenes(100000));
time("Fibonacci (30)               ", () => fibonacci(30));
time("String concat (10,000)       ", () => stringBench(10000));
time("Array map/filter/reduce (10k)", () => arrayBench(10000));
time("Object create+access (50,000)", () => objectBench(50000));

console.log("");
console.log("Done.");
