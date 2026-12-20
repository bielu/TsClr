// CLR Interop Example — accessing .NET types from TypeScript
// Run: node -r ./src/TsClr/register.cjs src/TsClr/cli.ts run examples/clr-interop/example.ts

import { DateTime, Guid, Environment, Convert, Math as MathClr } from 'clr:System';
import { File, Path, Directory } from 'clr:System.IO';

// === DateTime ===
console.log("=== DateTime ===");
const now = DateTime.Now;
console.log("Now:", now.ToString("yyyy-MM-dd HH:mm:ss"));
console.log("UTC:", DateTime.UtcNow.ToString());
console.log("Year:", now.Year);

// === Guid ===
console.log("\n=== Guid ===");
const id = Guid.NewGuid();
console.log("New GUID:", id.ToString());

// === Environment ===
console.log("\n=== Environment ===");
console.log("Machine:", Environment.MachineName);
console.log(".NET Version:", Environment.Version.ToString());
console.log("OS:", Environment.OSVersion.ToString());
console.log("Processors:", Environment.ProcessorCount);
console.log("64-bit:", Environment.Is64BitProcess);

// === Convert ===
console.log("\n=== Convert ===");
console.log("255 to hex:", Convert.ToString(255, 16));
console.log("'42' to int:", Convert.ToInt32("42"));
console.log("true to int:", Convert.ToInt32(true));

// === Math ===
console.log("\n=== Math (.NET) ===");
console.log("PI:", MathClr.PI);
console.log("E:", MathClr.E);
console.log("Sqrt(144):", MathClr.Sqrt(144));
console.log("Pow(2,10):", MathClr.Pow(2, 10));

// === File I/O ===
console.log("\n=== File I/O ===");
const tmpFile = Path.Combine(Path.GetTempPath(), "tsclr-interop-test.txt");
File.WriteAllText(tmpFile, "Hello from TypeScript on .NET!");
const content = File.ReadAllText(tmpFile);
console.log("Wrote and read:", content);
console.log("File exists:", File.Exists(tmpFile));
File.Delete(tmpFile);
console.log("Deleted, exists:", File.Exists(tmpFile));

// === Directory ===
console.log("\n=== Directory ===");
console.log("Current dir:", Directory.GetCurrentDirectory());
const tempDir = Path.GetTempPath();
console.log("Temp dir:", tempDir);

console.log("\nDone!");
