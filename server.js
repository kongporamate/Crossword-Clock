import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import vaultHandler from './api/vault.js';

const gzip = promisify(zlib.gzip);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = Number.parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.txt', '.svg']);
const gzipCache = new Map();

function resolveSafePath(requestPath) {
  const cleanUrl = requestPath.split('?')[0];
  let decoded;
  try {
    decoded = decodeURIComponent(cleanUrl);
  } catch {
    return null;
  }

  const normalized = decoded === '/' ? '/index.html' : decoded;
  const fullPath = path.resolve(PUBLIC_DIR, `.${normalized}`);
  if (!fullPath.startsWith(PUBLIC_DIR + path.sep) && fullPath !== PUBLIC_DIR) {
    return null;
  }
  return fullPath;
}

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (req.url === '/api/vault' || req.url.startsWith('/api/vault?')) {
    await vaultHandler(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  const filePath = resolveSafePath(req.url);
  if (!filePath) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    const targetPath = stat.isDirectory() ? path.join(filePath, 'index.html') : filePath;
    const ext = path.extname(targetPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isWordlist = path.basename(targetPath) === 'words.js';
    const cacheControl = isWordlist ? 'public, max-age=86400' : 'public, max-age=0, must-revalidate';

    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const canGzip = COMPRESSIBLE_EXTS.has(ext) && acceptEncoding.includes('gzip');

    let body;
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding',
    };

    if (canGzip) {
      const cached = gzipCache.get(targetPath);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        body = cached.data;
      } else {
        const raw = await fs.readFile(targetPath);
        body = await gzip(raw, { level: 6 });
        gzipCache.set(targetPath, { mtimeMs: stat.mtimeMs, data: body });
      }
      headers['Content-Encoding'] = 'gzip';
    } else {
      body = await fs.readFile(targetPath);
    }

    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);

    if (req.method === 'HEAD') {
      res.end();
    } else {
      res.end(body);
    }
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      if (req.url === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Crossword Clock listening on http://localhost:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
