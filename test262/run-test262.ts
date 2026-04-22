#!/usr/bin/env npx ts-node
/**
 * TC39 test262 runner for TsClr.
 *
 * Downloads test262 test files, compiles each through TsClr,
 * runs the output on .NET, and reports pass rate by feature.
 *
 * Usage:
 *   npx ts-node test262/run-test262.ts                  # run all basic tests
 *   npx ts-node test262/run-test262.ts --limit 100      # run first 100 tests
 *   npx ts-node test262/run-test262.ts --feature let     # run tests for specific feature
 */

import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "../src/TsClr/compiler";

const TEST262_DIR = path.join(__dirname, "test262-checkout");
const RUNTIME_DLL = path.resolve(__dirname, "../src/TsClr.Runtime/bin/Debug/net10.0/TsClr.Runtime.dll");

// === Download test262 if needed ===

function ensureTest262(): void {
  if (fs.existsSync(path.join(TEST262_DIR, "test"))) {
    console.log("[test262] Using existing checkout");
    return;
  }
  console.log("[test262] Cloning tc39/test262 (shallow)...");
  execSync(
    `git clone --depth 1 https://github.com/tc39/test262.git "${TEST262_DIR}"`,
    { stdio: ["pipe", "pipe", "pipe"] }
  );
  console.log("[test262] Clone complete");
}

// === Parse test262 frontmatter ===

interface TestMeta {
  description: string;
  features: string[];
  flags: string[];
  negative?: { phase: string; type: string };
  includes: string[];
}

function parseMeta(source: string): TestMeta {
  const meta: TestMeta = { description: "", features: [], flags: [], includes: [] };
  const match = source.match(/\/\*---([\s\S]*?)---\*\//);
  if (!match) return meta;

  const yaml = match[1];
  const descMatch = yaml.match(/description:\s*(.+)/);
  if (descMatch) meta.description = descMatch[1].trim();

  const featMatch = yaml.match(/features:\s*\[(.*?)\]/);
  if (featMatch) meta.features = featMatch[1].split(",").map(s => s.trim());

  const flagMatch = yaml.match(/flags:\s*\[(.*?)\]/);
  if (flagMatch) meta.flags = flagMatch[1].split(",").map(s => s.trim());

  const negMatch = yaml.match(/negative:\s*\n\s*phase:\s*(\w+)\s*\n\s*type:\s*(\w+)/);
  if (negMatch) meta.negative = { phase: negMatch[1], type: negMatch[2] };

  const inclMatch = yaml.match(/includes:\s*\[(.*?)\]/);
  if (inclMatch) meta.includes = inclMatch[1].split(",").map(s => s.trim());

  return meta;
}

// === Load harness files ===

function loadHarness(names: string[]): string {
  const harnessDir = path.join(TEST262_DIR, "harness");
  let result = "";
  // Always include assert.js and sta.js
  for (const name of ["assert.js", "sta.js", ...names]) {
    const filePath = path.join(harnessDir, name);
    if (fs.existsSync(filePath)) {
      result += fs.readFileSync(filePath, "utf-8") + "\n";
    }
  }
  return result;
}

// === Run a single test ===

interface TestResult {
  file: string;
  passed: boolean;
  error?: string;
  skipped?: boolean;
  skipReason?: string;
}

// Features we know we don't support yet
// Features we can't yet run — each is a runtime built-in gap or architecture limitation
const UNSUPPORTED_FEATURES = new Set([
  // Architecture limitations
  "async-iteration",       // needs async for-of + async generators
  "top-level-await",       // needs module-level async
  "import.meta",           // needs module metadata
  "dynamic-import",        // needs runtime import()
  "tail-call-optimization",// CLR doesn't guarantee TCO
  "cross-realm",           // needs multiple Realm instances
  "caller",                // Function.caller/arguments.caller
  "IsHTMLDDA",             // browser-specific

  // Missing runtime built-ins
  "Atomics",               // shared memory atomics
  "SharedArrayBuffer",     // shared memory
  "Temporal",              // full date/time API
  "ShadowRealm",          // sandboxed evaluation
  "resizable-arraybuffer", // resizable ArrayBuffer
  "arraybuffer-transfer",  // ArrayBuffer.transfer
  "Float16Array",          // 16-bit float typed array

  // Advanced regex features
  "regexp-v-flag",
  "regexp-unicode-property-escapes",
  "regexp-named-groups",
  "regexp-match-indices",
  "regexp-lookbehind",
  "hashbang",

  // ES2024+ proposals not yet in runtime
  "iterator-helpers",
  "set-methods",
  "promise-with-resolvers",
  "json-parse-with-source",
  "array-grouping",
  "String.prototype.isWellFormed",
  "well-formed-json-stringify",
  "AggregateError",
  "class-static-block",
  "class-fields-private",
  "class-methods-private",
  "class-static-fields-private",
  "class-static-methods-private",
]);

// We now support module tests (treated same as script) and async tests (via $DONE)
const UNSUPPORTED_FLAGS = new Set(["raw"]);

function shouldSkip(meta: TestMeta, source: string): string | null {
  for (const f of meta.flags) {
    if (UNSUPPORTED_FLAGS.has(f)) return `unsupported flag: ${f}`;
  }
  for (const f of meta.features) {
    if (UNSUPPORTED_FEATURES.has(f)) return `unsupported feature: ${f}`;
  }
  if (meta.negative?.phase === "parse") return "parse-phase negative test";
  // Skip tests that directly or indirectly use eval() — TsClr is AOT, no eval support
  if (/\beval\s*[\(\)]/.test(source)) return "uses eval()";
  // Skip tests that use the Function constructor for dynamic code gen — AOT can't support this
  if (/(?:new\s+Function\s*\(|=\s*Function\s*\()/.test(source)) return "uses Function constructor";
  // Skip tests that use with statement — not supported in strict mode or AOT
  if (/\bwith\s*\(/.test(source)) return "uses with()";
  // Skip tests that use private class fields/methods (#field) — not yet implemented
  if (/#[a-zA-Z_]/.test(source)) return "uses private fields";
  // Skip tests using dynamic import() or import.meta — AOT limitation
  if (/\bimport\s*\(/.test(source)) return "uses dynamic import";
  // Skip tests using import.defer — not yet supported
  if (/\bimport\s*\.\s*defer\b/.test(source)) return "uses import.defer";
  // Skip tests/fixtures using TypeScript export = syntax
  if (/\bexport\s*=\s/.test(source)) return "uses export = (TS syntax)";
  // Skip tests with static constructor() — TS parser rejects this as invalid syntax
  if (/\bstatic\s+constructor\s*\(/.test(source)) return "uses static constructor (TS parser limitation)";
  return null;
}

function runSingleTest(testFile: string): TestResult {
  const source = fs.readFileSync(testFile, "utf-8");
  const meta = parseMeta(source);
  const rel = path.relative(TEST262_DIR, testFile);

  // Skip fixture files — these are companion files for other tests, not standalone
  if (testFile.includes("_FIXTURE")) {
    return { file: rel, passed: false, skipped: true, skipReason: "fixture file" };
  }
  // Skip fixture files in import-defer directories (they depend on import.defer support)
  if (testFile.includes("import-defer")) {
    return { file: rel, passed: false, skipped: true, skipReason: "import-defer test" };
  }

  const skipReason = shouldSkip(meta, source);
  if (skipReason) {
    return { file: rel, passed: false, skipped: true, skipReason };
  }

  try {
    // Build full source: harness + test
    const harness = loadHarness(meta.includes);
    // Add $DONE for async tests and print for the harness
    const preamble = `
      var $DONE_CALLED = false;
      function $DONE(err) { if (err) throw err; $DONE_CALLED = true; }
      globalThis.$DONE = $DONE;
      function print(x) { console.log(x); }
    `;
    // Add "use strict" for onlyStrict tests
    const useStrict = meta.flags.includes("onlyStrict") ? '"use strict";\n' : "";
    const fullSource = useStrict + preamble + "\n" + harness + "\n" + source;

    // Write to temp file
    const tmpDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "t262-"));
    const srcPath = path.join(tmpDir, "test.js");
    fs.writeFileSync(srcPath, fullSource, "utf-8");

    // Compile
    const result = compile({
      inputFiles: [srcPath],
      assemblyName: "T262",
      outputDir: tmpDir,
    });

    // Write IL
    fs.writeFileSync(path.join(tmpDir, "T262.il"), result.il, "utf-8");
    if (result.importsJson) {
      fs.writeFileSync(path.join(tmpDir, "tsclr.imports.json"), result.importsJson, "utf-8");
    }

    // Write project files
    fs.writeFileSync(path.join(tmpDir, "T262.ilproj"), `<Project Sdk="Microsoft.NET.Sdk.IL">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
  <ItemGroup><Reference Include="TsClr.Runtime"><HintPath>${RUNTIME_DLL}</HintPath></Reference></ItemGroup>
</Project>`, "utf-8");
    fs.writeFileSync(path.join(tmpDir, "global.json"), JSON.stringify({
      "msbuild-sdks": { "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107" }
    }), "utf-8");

    // Build
    execSync(`dotnet build T262.ilproj -v q`, {
      cwd: tmpDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"], timeout: 15000,
    });

    // Copy runtime
    const binDir = path.join(tmpDir, "bin/Debug/net10.0");
    if (!fs.existsSync(path.join(binDir, "TsClr.Runtime.dll"))) {
      fs.copyFileSync(RUNTIME_DLL, path.join(binDir, "TsClr.Runtime.dll"));
    }
    if (fs.existsSync(path.join(tmpDir, "tsclr.imports.json"))) {
      fs.copyFileSync(path.join(tmpDir, "tsclr.imports.json"), path.join(binDir, "tsclr.imports.json"));
    }

    // Run
    execSync(`dotnet exec "${path.join(binDir, "T262.dll")}"`, {
      cwd: tmpDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"], timeout: 10000,
    });

    // If we got here, no exception was thrown
    if (meta.negative) {
      // Test expected an error but we didn't throw one
      fs.rmSync(tmpDir, { recursive: true, force: true });
      return { file: rel, passed: false, error: `Expected ${meta.negative.type} but no error thrown` };
    }

    fs.rmSync(tmpDir, { recursive: true, force: true });
    return { file: rel, passed: true };
  } catch (err: any) {
    const msg = err.message || err.stderr || String(err);

    if (meta.negative) {
      // Test expected an error — check if the right type was thrown
      if (msg.includes(meta.negative.type)) {
        return { file: rel, passed: true };
      }
    }

    // Include stderr/stdout from execSync for build/run errors
    const stderr = err.stderr?.toString?.() || "";
    const stdout = err.stdout?.toString?.() || "";
    const detail = stderr || stdout || msg;
    return { file: rel, passed: false, error: detail.substring(0, 200) };
  }
}

// === Collect test files ===

function collectTests(dir: string, limit: number, featureFilter?: string): string[] {
  const results: string[] = [];

  function walk(d: string): void {
    if (results.length >= limit) return;
    for (const entry of fs.readdirSync(d)) {
      if (results.length >= limit) return;
      const full = path.join(d, entry);
      if (fs.statSync(full).isDirectory()) {
        walk(full);
      } else if (entry.endsWith(".js")) {
        if (featureFilter) {
          const src = fs.readFileSync(full, "utf-8");
          if (!src.includes(featureFilter)) continue;
        }
        results.push(full);
      }
    }
  }

  walk(dir);
  return results;
}

// === Main ===

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const limitIdx = args.indexOf("--limit");
  const limit = limitIdx >= 0 ? parseInt(args[limitIdx + 1]) : 200;
  const featureIdx = args.indexOf("--feature");
  const feature = featureIdx >= 0 ? args[featureIdx + 1] : undefined;

  // Ensure runtime is built
  console.log("[test262] Building runtime...");
  execSync("dotnet build src/TsClr.Runtime/TsClr.Runtime.csproj -c Debug -v q", {
    cwd: path.resolve(__dirname, ".."),
    encoding: "utf-8",
    stdio: ["pipe", "pipe", "pipe"],
  });

  ensureTest262();

  // Collect from both language/ and built-in/ directories
  const testDirs = [
    path.join(TEST262_DIR, "test", "language"),
    path.join(TEST262_DIR, "test", "built-ins"),
  ];
  console.log(`[test262] Collecting tests (limit: ${limit})...`);
  let tests: string[] = [];
  for (const testDir of testDirs) {
    if (tests.length >= limit) break;
    tests = tests.concat(collectTests(testDir, limit - tests.length, feature));
  }
  console.log(`[test262] Running ${tests.length} tests...\n`);

  let passed = 0, failed = 0, skipped = 0, errors = 0;
  const failures: TestResult[] = [];
  const featureStats = new Map<string, { pass: number; fail: number }>();

  for (let i = 0; i < tests.length; i++) {
    const result = runSingleTest(tests[i]);

    if (result.skipped) {
      skipped++;
      process.stdout.write("s");
    } else if (result.passed) {
      passed++;
      process.stdout.write(".");
    } else {
      failed++;
      failures.push(result);
      process.stdout.write("F");
    }

    if ((i + 1) % 50 === 0) {
      process.stdout.write(` ${i + 1}/${tests.length}\n`);
    }
  }

  console.log(`\n\n=== test262 Results ===`);
  console.log(`Passed:  ${passed}`);
  console.log(`Failed:  ${failed}`);
  console.log(`Skipped: ${skipped}`);
  console.log(`Total:   ${tests.length}`);
  console.log(`Pass rate: ${((passed / (passed + failed)) * 100).toFixed(1)}%`);

  // Dump all failures to file for analysis
  if (failures.length > 0 && process.env.DUMP_FAILURES) {
    const fs2 = require("fs");
    fs2.writeFileSync("/tmp/test262-all-failures.txt", failures.map((f: any) => `${f.file}\t${(f.error || "").substring(0, 200)}`).join("\n"));
  }

  if (failures.length > 0) {
    // Group failures by error pattern
    const errorGroups = new Map<string, number>();
    for (const f of failures) {
      const key = (f.error || "unknown").substring(0, 80).replace(/\/.*?\//, "").trim();
      errorGroups.set(key, (errorGroups.get(key) || 0) + 1);
    }
    console.log(`\nFailure patterns (top 15):`);
    const sorted = [...errorGroups.entries()].sort((a, b) => b[1] - a[1]);
    for (const [pattern, count] of sorted.slice(0, 15)) {
      console.log(`  ${count}x: ${pattern}`);
    }

    // Show first 5 files for each top error pattern
    const errorFileGroups = new Map<string, string[]>();
    for (const f of failures) {
      const key = (f.error || "unknown").substring(0, 80).replace(/\/.*?\//, "").trim();
      if (!errorFileGroups.has(key)) errorFileGroups.set(key, []);
      if (errorFileGroups.get(key)!.length < 3)
        errorFileGroups.get(key)!.push(f.file);
    }
    console.log(`\nExample files per pattern:`);
    for (const [pattern] of sorted.slice(0, 8)) {
      const files = errorFileGroups.get(pattern) || [];
      console.log(`  "${pattern.substring(0, 60)}"`);
      for (const f of files) console.log(`    - ${f}`);
    }
  }
}

main().catch(console.error);
