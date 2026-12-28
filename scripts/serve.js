// Tiny static file server for local use and for the browser tests.
// No dependencies. Serves ./web. Optionally maps one URL path to another file
// (used by the tests to serve a waits.json produced in a temp folder).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export function createServer({ webDir = path.join(ROOT, 'web'), overrides = {} } = {}) {
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = overrides[urlPath];
    if (!file) {
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      file = path.join(webDir, rel);
      if (!file.startsWith(webDir)) { res.writeHead(403).end(); return; }
    }
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(body);
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080);
  createServer().listen(port, '127.0.0.1', () =>
    console.log(`Serving web/ at http://127.0.0.1:${port}`));
}
