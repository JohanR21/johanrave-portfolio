#!/usr/bin/env node
// npm run serve:dist [-- --port 8788] — sirve dist/ solo en 127.0.0.1 imitando a
// Cloudflare Pages en lo que importa para las pruebas:
//   - aplica las cabeceras de dist/_headers (las reglas con host se ignoran);
//   - x/index.html se sirve en /x/, y /x y /x/index.html redirigen (308) a /x/;
//   - una ruta desconocida responde 404 con el cuerpo de 404.html;
//   - _headers y _redirects no se publican como archivos.
// Sin dependencias. No sirve para producción: es la base de npm run audit:browser.

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headersForPath, parseHeaders } from '../src/lib/headers.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
const HIDDEN = new Set(['/_headers', '/_redirects', '/_routes.json', '/_worker.js']);

/**
 * @param {{ dir?: string, port?: number, host?: string }} [opts]
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export function startServer({ dir, port = 0, host = '127.0.0.1' } = {}) {
  const root = resolve(dir ?? fileURLToPath(new URL('../dist', import.meta.url)));
  if (!existsSync(join(root, 'index.html'))) throw new Error(`no hay un build en ${root}: ejecuta npm run build`);
  const rules = parseHeaders(readFileSync(join(root, '_headers'), 'utf8'));

  const isFile = (p) => existsSync(p) && statSync(p).isFile();
  const inside = (p) => p === root || p.startsWith(root + sep);

  const server = createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname);
    } catch {
      pathname = '/__invalido__';
    }
    const send = (status, body, type, extra = {}) => {
      for (const [k, v] of headersForPath(rules, pathname)) res.appendHeader(k, v);
      res.writeHead(status, { ...(type ? { 'Content-Type': type } : {}), ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const notFound = () => send(404, readFileSync(join(root, '404.html')), TYPES['.html']);

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method Not Allowed', TYPES['.txt'], { Allow: 'GET, HEAD' });
    if (pathname.includes('\0') || HIDDEN.has(pathname)) return notFound();

    const target = normalize(join(root, pathname));
    if (!inside(target)) return notFound();

    if (pathname.endsWith('/index.html')) return send(308, '', null, { Location: pathname.slice(0, -'index.html'.length) });
    if (pathname.endsWith('/')) {
      const index = join(target, 'index.html');
      return isFile(index) ? send(200, readFileSync(index), TYPES['.html']) : notFound();
    }
    if (isFile(target)) {
      return send(200, readFileSync(target), TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream');
    }
    if (isFile(join(target, 'index.html'))) return send(308, '', null, { Location: `${pathname}/` });
    return notFound();
  });

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const { port: actual } = /** @type {import('node:net').AddressInfo} */ (server.address());
      resolvePromise({
        url: `http://${host}:${actual}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

// Uso directo: node scripts/serve-dist.mjs [--port N] [--dir ruta]
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? process.argv[i + 1] : undefined;
  };
  const { url } = await startServer({ dir: arg('--dir'), port: Number(arg('--port') ?? 8788) });
  console.log(`dist/ servido en ${url}/ (solo local, Ctrl+C para detener)`);
}
