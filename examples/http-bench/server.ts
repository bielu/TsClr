// HTTP server benchmark — measures requests/second and response time
// Run: node -r ./src/TsClr/register.cjs src/TsClr/cli.ts run examples/http-bench/server.ts
const http = require('http');

const server = http.createServer((req: any, res: any) => {
  if (req.url === '/json') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ message: 'Hello World', timestamp: Date.now() }));
  } else if (req.url === '/large') {
    res.setHeader('Content-Type', 'text/plain');
    // ~10KB response
    var body = '';
    for (var i = 0; i < 100; i++) {
      body += 'The quick brown fox jumps over the lazy dog. ';
    }
    res.end(body);
  } else {
    res.end('Hello World!');
  }
});

server.listen(8765, () => {
  console.log('Benchmark server on http://localhost:8765');
  console.log('Endpoints: /, /json, /large');
  console.log('Run: wrk -t4 -c100 -d10s http://localhost:8765/');
});
