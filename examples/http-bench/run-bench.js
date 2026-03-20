#!/usr/bin/env node
// HTTP benchmark client — measures latency and throughput
// Usage: node run-bench.js [port] [endpoint] [duration_secs]
const http = require('http');

const PORT = parseInt(process.argv[2] || '8765');
const ENDPOINT = process.argv[3] || '/';
const DURATION = parseInt(process.argv[4] || '5') * 1000;
const CONCURRENCY = 50;

const URL = `http://localhost:${PORT}${ENDPOINT}`;

function makeRequest() {
  return new Promise((resolve, reject) => {
    const start = process.hrtime.bigint();
    const req = http.get(URL, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        const elapsed = Number(process.hrtime.bigint() - start) / 1e6; // ms
        resolve({ status: res.statusCode, latency: elapsed, bytes: data.length });
      });
    });
    req.on('error', (e) => reject(e));
    req.setTimeout(5000, () => { req.destroy(); reject(new Error('timeout')); });
  });
}

async function runBenchmark() {
  console.log(`Benchmarking ${URL}`);
  console.log(`Duration: ${DURATION/1000}s, Concurrency: ${CONCURRENCY}`);
  console.log('');

  // Warmup
  for (let i = 0; i < 20; i++) await makeRequest().catch(() => {});

  const latencies = [];
  let completed = 0;
  let errors = 0;
  let totalBytes = 0;
  const startTime = Date.now();

  // Run concurrent workers
  const workers = [];
  for (let w = 0; w < CONCURRENCY; w++) {
    workers.push((async () => {
      while (Date.now() - startTime < DURATION) {
        try {
          const r = await makeRequest();
          latencies.push(r.latency);
          totalBytes += r.bytes;
          completed++;
        } catch {
          errors++;
        }
      }
    })());
  }

  await Promise.all(workers);
  const elapsed = (Date.now() - startTime) / 1000;

  // Sort latencies for percentiles
  latencies.sort((a, b) => a - b);
  const p = (pct) => latencies[Math.floor(latencies.length * pct / 100)] || 0;
  const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;

  console.log(`Results:`);
  console.log(`  Requests:    ${completed} (${errors} errors)`);
  console.log(`  Throughput:  ${(completed / elapsed).toFixed(0)} req/s`);
  console.log(`  Data:        ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  Latency:`);
  console.log(`    Avg:       ${avg.toFixed(2)}ms`);
  console.log(`    P50:       ${p(50).toFixed(2)}ms`);
  console.log(`    P90:       ${p(90).toFixed(2)}ms`);
  console.log(`    P99:       ${p(99).toFixed(2)}ms`);
  console.log(`    Min:       ${latencies[0]?.toFixed(2)}ms`);
  console.log(`    Max:       ${latencies[latencies.length-1]?.toFixed(2)}ms`);
}

runBenchmark().catch(console.error);
