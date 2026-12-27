'use strict';
// A small static server for www/, for development and the browser tests.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'www');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function serve(port) {
  const server = http.createServer((req, res) => {
    let file;
    try {
      file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    } catch (err) {
      res.writeHead(400).end();
      return;
    }
    if (file.endsWith(path.sep)) file += 'index.html';
    if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
    });
  });
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => resolve(server)));
}

module.exports = { serve };

if (require.main === module) {
  const port = Number(process.env.PORT) || 8000;
  serve(port).then(() => console.log(`http://localhost:${port}/`));
}
