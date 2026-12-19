/**
 * Local development server: serves the static app and runs the Vercel-style functions in api/.
 *   node scripts/dev-server.mjs [port]        (default 5173)
 * Without Redis env vars the API uses the file store at .data/tabcraft-v2.json.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || process.env.PORT || 5173);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function apiHandler(pathname) {
  const rel = pathname.replace(/^\/api\//, '').replace(/\/+$/, '');
  if (!/^[a-z0-9/_-]+$/i.test(rel) || rel.includes('_lib')) return null;
  const file = path.join(ROOT, 'api', rel + '.js');
  if (!fs.existsSync(file)) return null;
  return require(file);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const handler = apiHandler(url.pathname);
    if (!handler) {
      res.statusCode = 404;
      res.end('{"ok":false,"error":"NOT_FOUND"}');
      return;
    }
    req.query = Object.fromEntries(url.searchParams.entries());
    try {
      await handler(req, res);
    } catch (e) {
      console.error(e);
      res.statusCode = 500;
      res.end();
    }
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, () => console.log(`TabCraft dev server: http://localhost:${PORT}`));
