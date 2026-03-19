// TsClr Example — edit this file and run: npm run example
import * as fs from 'fs';

const greet = "Hello from TypeScript on .NET!";
console.log(greet);

console.log(navigator.userAgent);
console.log(navigator.platform);

const names = [
  { name: "Alice", age: 30 },
  { name: "Bob", age: 25 },
  { name: "Charlie", age: 35 },
]
.filter(p => p.age >= 30)
.map(p => p.name);

console.log("People 30+: " + names.join(", "));

const abortController = new AbortController();
const signal = abortController.signal;

console.log(signal.aborted); // false
abortController.abort();
console.log(signal.aborted); // true

const url = new URL("https://example.com/path?query=123#fragment");
console.log("URL origin:", url.origin);
console.log("URL pathname:", url.pathname);
console.log("URL search params:", url.searchParams.get("query"));

const response = await fetch("https://jsonplaceholder.typicode.com/todos/1");
const data = await response.text();
console.log("Fetched data:", data);



export {};