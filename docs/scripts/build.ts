import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const WARNING = /\[warn\]|warning/i;
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const ORIGIN = 'http://docs.local';
const ATTRIBUTE = /\s(?:href|src)="([^"]*)"/g;
const ID = /\sid="([^"]*)"/g;

const run = spawnSync('pnpm', ['exec', 'astro', 'build'], {
  encoding: 'utf8',
  env: { ...process.env, FORCE_COLOR: '0' },
});
const said = `${run.stdout ?? ''}${run.stderr ?? ''}`;
process.stdout.write(said);
const warnings = said.split('\n').filter((line) => WARNING.test(line));
if (run.status !== 0) process.exit(run.status ?? 1);
if (warnings.length > 0) {
  process.stderr.write(`\nThe docs build warned, and a warning fails it:\n${warnings.join('\n')}\n`);
  process.exit(1);
}

function htmlFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return htmlFiles(path);
    return entry.name.endsWith('.html') ? [path] : [];
  });
}

function unescape(value: string): string {
  return value.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'");
}

const base = (process.env.DOCS_BASE ?? '').replace(/\/+$/, '');
const pages = htmlFiles(DIST);

if (base) {
  const rooted = new RegExp(`(href|src)="/(?!/|${base.slice(1)}/)`, 'g');
  let links = 0;
  for (const file of pages) {
    const text = readFileSync(file, 'utf8');
    const moved = text.replace(rooted, (_match, attribute: string) => {
      links += 1;
      return `${attribute}="${base}/`;
    });
    if (moved !== text) writeFileSync(file, moved);
  }
  process.stdout.write(`Moved ${links} links under ${base}/ for a site served there.\n`);
}

const ids = new Map<string, Set<string>>();
function idsIn(file: string): Set<string> {
  let found = ids.get(file);
  if (!found) {
    found = new Set([...readFileSync(file, 'utf8').matchAll(ID)].map((match) => unescape(match[1]!)));
    ids.set(file, found);
  }
  return found;
}

function fileAt(pathname: string): string | null {
  const local = join(DIST, decodeURIComponent(pathname.slice(base.length)));
  for (const candidate of [local, join(local, 'index.html'), `${local}.html`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const broken: string[] = [];
let checked = 0;
for (const page of pages) {
  const at = new URL(`${base}/${relative(DIST, page)}`, ORIGIN);
  for (const match of readFileSync(page, 'utf8').matchAll(ATTRIBUTE)) {
    const raw = unescape(match[1]!);
    if (raw === '' || raw.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(raw)) continue;
    checked += 1;
    const url = new URL(raw, at);
    const target = url.pathname.startsWith(`${base}/`) ? fileAt(url.pathname) : null;
    const anchor = decodeURIComponent(url.hash.slice(1));
    if (!target) broken.push(`${relative(DIST, page)}: ${raw} leads to no file`);
    else if (anchor && target.endsWith('.html') && !idsIn(target).has(anchor)) {
      broken.push(`${relative(DIST, page)}: ${raw} names no heading or id there`);
    }
  }
}
if (broken.length > 0) {
  process.stderr.write(`\n${broken.length} broken link(s) in the built site:\n${broken.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(
  `Checked ${checked} links in ${pages.length} pages under ${base || '/'}: none broken.\n`,
);
