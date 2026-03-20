const express = require('express')
const http = require('http')
const app = express()
const port = 3005

app.get('/', (req: any, res: any) => {
  res.send('Hello World!')
})

// Use our HTTP server directly instead of app.listen
const server = http.createServer((req: any, res: any) => {
  app.handle(req, res, (err: any) => {
    if (err) console.error('Express error:', err.message || err)
    res.writeHead(err ? 500 : 404)
    res.end(err ? 'Error' : 'Not Found')
  })
})

server.listen(port, () => {
  console.log(`Example app listening on port ${port}`)
});
