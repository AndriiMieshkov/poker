import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { runChain } from './Router.js';
import { errorResponse } from './middleware.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const isResponse = (r) => r && typeof r === 'object' && 'status' in r && 'body' in r;

/**
 * Builds the `(req, res)` listener for node:http:
 * CORS → API routes → (in production) the built Vue app with SPA fallback.
 */
export function createHttpHandler({ router, config, logger }) {
  const send = (res, status, body, { headers = {}, cookies = [] } = {}) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(payload);
  };

  return async function handle(req, res) {
    const started = performance.now();
    const { pathname } = new URL(req.url, 'http://localhost');

    res.setHeader('Access-Control-Allow-Origin', config.corsOrigin);
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '600',
      });
      return res.end();
    }

    try {
      if (!pathname.startsWith('/api/') && config.clientDist && req.method === 'GET') {
        return await serveStatic(res, config.clientDist, pathname);
      }

      const match = router.match(req.method, pathname);
      if (!match) return send(res, 404, { error: { code: 'NOT_FOUND', message: `No route for ${pathname}` } });
      if (match.allowed) {
        res.setHeader('Allow', match.allowed.join(', '));
        return send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' } });
      }

      const ctx = { req, res, params: match.params, body: undefined, user: null };
      const result = await runChain(match.handlers, ctx);
      if (isResponse(result)) send(res, result.status, result.body, result);
      else send(res, 200, result);
    } catch (err) {
      const { status, body, headers } = errorResponse(err, logger);
      send(res, status, body, { headers });
    } finally {
      logger.debug('http', { method: req.method, path: pathname, status: res.statusCode, ms: Math.round(performance.now() - started) });
    }
  };
}

async function serveStatic(res, root, pathname) {
  let file = path.join(root, path.normalize(decodeURIComponent(pathname)));
  if (!file.startsWith(root)) file = path.join(root, 'index.html'); // path traversal guard

  let info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    file = path.join(root, 'index.html'); // SPA fallback for client-side routes
    info = await stat(file);
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    'Content-Type': MIME[ext] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  createReadStream(file).pipe(res);
}
