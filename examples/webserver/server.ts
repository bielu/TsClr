const http = require('http');

const server = http.createServer((req: any, res: any) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Hello, World!\n');
});

const PORT = 3000;

server.listen(PORT, 'localhost', () => {
  console.log(`http.createServer() demo`);
  console.log(`Server running at http://localhost:${PORT}/`);
});
