// TsClr Performance Benchmark
// Runs under both Node.js and TsClr (.NET CLR)
// Usage:
//   Node:  node -r ./src/TsClr/register.cjs performance/benchmark.ts
//   CLR:   node -r ./src/TsClr/register.cjs src/cli/index.ts build performance/benchmark.ts && dotnet .out/bin/Debug/net11.0/benchmark.dll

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

// === Benchmark 6: Pure numeric loop (stresses $fast variant with loops) ===

function numericSum(n: number): number {
  let sum = 0;
  for (let i = 1; i <= n; i++) {
    sum = sum + i;
  }
  return sum;
}

// === Benchmark 7: Tight numeric computation ===

function mandelbrot(size: number): number {
  let count = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cr = (x * 2.0 / size) - 1.5;
      const ci = (y * 2.0 / size) - 1.0;
      let zr = 0.0;
      let zi = 0.0;
      let i = 0;
      while (i < 50 && zr * zr + zi * zi < 4.0) {
        const tr = zr * zr - zi * zi + cr;
        zi = 2.0 * zr * zi + ci;
        zr = tr;
        i = i + 1;
      }
      if (i === 50) count = count + 1;
    }
  }
  return count;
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
// Numeric sum and Mandelbrot require $fast loop support (in progress)
// time("Numeric sum (1,000,000)      ", () => numericSum(1000000));
// time("Mandelbrot (200x200)         ", () => mandelbrot(200));

console.log("");
console.log("Done.");
