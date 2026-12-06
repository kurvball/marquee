import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export interface StaticOptions {
  readonly root: string;
  readonly bar?: string;
}

export interface Found {
  readonly path: string;
  readonly folder: boolean;
}

const addressOf = (url: string): URL =>
  url.startsWith('/') ? new URL(`http://preview${url}`) : new URL(url, 'http://preview');

export function fileFor(root: string, url: string): Found | null {
  let path: string;
  try {
    path = decodeURIComponent(addressOf(url).pathname);
  } catch {
    return null;
  }
  if (path.includes('\0') || !existsSync(root)) return null;
  const base = realpathSync(resolve(root));
  const asked = resolve(base, `.${sep}${normalize(path)}`);
  if (!existsSync(asked)) return null;
  const found = realpathSync(asked);
  if (found !== base && !found.startsWith(`${base}${sep}`)) return null;
  const stat = statSync(found);
  if (stat.isFile()) return { path: found, folder: false };
  const index = join(found, 'index.html');
  return stat.isDirectory() && existsSync(index) ? { path: index, folder: true } : null;
}

export function withBar(html: string, bar: string | undefined): string {
  if (!bar) return html;
  const tag = `<script src="${bar.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}" defer></script>`;
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at === -1 ? `${html}${tag}` : `${html.slice(0, at)}${tag}${html.slice(at)}`;
}

function answer(options: StaticOptions, req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  const found = fileFor(options.root, req.url ?? '/');
  if (found === null) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found.\n');
    return;
  }
  const asked = addressOf(req.url ?? '/');
  if (found.folder && !asked.pathname.endsWith('/')) {
    res.writeHead(301, { location: `/${asked.pathname.replace(/^\/+/, '')}/${asked.search}` }).end();
    return;
  }
  const type = TYPES[extname(found.path).toLowerCase()] ?? 'application/octet-stream';
  const headers = { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' };
  if (type.startsWith('text/html')) {
    const body = withBar(readFileSync(found.path, 'utf8'), options.bar);
    res.writeHead(200, { ...headers, 'content-length': Buffer.byteLength(body) });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': statSync(found.path).size });
  if (req.method === 'HEAD') res.end();
  else createReadStream(found.path).pipe(res);
}

export const serveStatic = (options: StaticOptions): Server =>
  createServer((req, res) => answer(options, req, res));

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const bar = env.MARQUEE_ANSWERS ? { bar: env.MARQUEE_ANSWERS } : {};
  serveStatic({ root: env.MARQUEE_SITE ?? '/srv/site', ...bar }).listen(Number(env.PORT ?? 8080), '0.0.0.0');
}
