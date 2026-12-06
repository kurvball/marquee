import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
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
  try {
    const path = decodeURIComponent(addressOf(url).pathname);
    if (path.includes('\0') || !existsSync(root)) return null;
    const base = realpathSync(resolve(root));
    const asked = resolve(base, `.${sep}${normalize(path)}`);
    if (!existsSync(asked)) return null;
    const found = realpathSync(asked);
    if (found !== base && !found.startsWith(`${base}${sep}`)) return null;
    if (
      relative(base, found)
        .split(sep)
        .some((part) => part.startsWith('.'))
    )
      return null;
    const stat = statSync(found);
    if (stat.isFile()) return path.endsWith('/') ? null : { path: found, folder: false };
    const index = join(found, 'index.html');
    return stat.isDirectory() && existsSync(index) ? { path: index, folder: true } : null;
  } catch {
    return null;
  }
}

export function withBar(html: string, bar: string | undefined): string {
  if (!bar) return html;
  const tag = `<script src="${bar.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}" defer></script>`;
  const at = [...html.matchAll(/<\/body\s*>/gi)].at(-1)?.index;
  return at === undefined ? `${html}${tag}` : `${html.slice(0, at)}${tag}${html.slice(at)}`;
}

function failed(res: ServerResponse): void {
  if (res.headersSent) res.destroy();
  else
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end('The file could not be read.\n');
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
  const headers = {
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-cache',
    ...(type === 'image/svg+xml' && { 'content-security-policy': 'sandbox' }),
  };
  if (type.startsWith('text/html')) {
    const body = withBar(readFileSync(found.path, 'utf8'), options.bar);
    res.writeHead(200, { ...headers, 'content-length': Buffer.byteLength(body) });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  const size = statSync(found.path).size;
  const stream = createReadStream(found.path);
  stream.on('error', () => failed(res));
  stream.on('open', () => {
    res.writeHead(200, { ...headers, 'content-length': size });
    if (req.method === 'HEAD') {
      stream.destroy();
      res.end();
    } else stream.pipe(res);
  });
}

export const serveStatic = (options: StaticOptions): Server =>
  createServer((req, res) => {
    try {
      answer(options, req, res);
    } catch {
      failed(res);
    }
  });

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const bar = env.MARQUEE_ANSWERS ? { bar: env.MARQUEE_ANSWERS } : {};
  serveStatic({ root: env.MARQUEE_SITE ?? '/srv/site', ...bar }).listen(Number(env.PORT ?? 8080), '0.0.0.0');
}
