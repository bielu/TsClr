// TsClr Example — edit this file and run: npm run example
import * as fs from 'fs';

const greet = "Hello from TypeScript on .NET!";
console.log(greet);

function fibonacci(n: number): number {
  if (n <= 1) return n;
  return fibonacci(n - 1) + fibonacci(n - 2);
}

for (let i = 0; i < 10; i++) {
  console.log(`fib(${i}) = ${fibonacci(i)}`);
}

const people = [
  { name: "Alice", age: 30 },
  { name: "Bob", age: 25 },
  { name: "Charlie", age: 35 },
];

const names = people
  .filter(p => p.age >= 30)
  .map(p => p.name);

console.log("People 30+: " + names.join(", "));

const response = await fetch("https://jsonplaceholder.typicode.com/todos/1");
const data = await response.text();
console.log("Fetched data:", data);

const fileContents = fs.readFileSync("example.ts", "utf-8");
console.log("File contents of example.ts:\n" + fileContents);

export {};