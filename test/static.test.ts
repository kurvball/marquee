import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fileFor, serveStatic, withBar } from '../src/relay/static.ts';

const made: string[] = [];
const running: Server[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((each) => new Promise((done) => each.close(done))));
  for (const each of made.splice(0)) rmSync(each, { recursive: true, force: true });
});

function site(): string {
  const around = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'marquee-site-'));
  made.push(around);
  const root = join(around, 'site');
  mkdirSync(join(root, 'data', 'scenarios'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<html><body><h1>Stage</h1></body></html>');
  writeFileSync(join(root, 'data', 'index.html'), '<p>No body here</p>');
  writeFileSync(join(root, 'data', 'index.json'), '{"ok":true}');
  writeFileSync(join(root, 'data', 'shot.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(join(root, '.env'), 'TOKEN=hidden');
  writeFileSync(join(around, 'outside.txt'), 'not the site');
  symlinkSync(join(around, 'outside.txt'), join(root, 'data', 'outside.txt'));
  return root;
}

async function started(root: string, bar?: string): Promise<string> {
  const server = serveStatic({ root, ...(bar !== undefined && { bar }) });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  running.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("a folder's preview, served by Marquee's static server", () => {
  it('serves the folder, an index for a folder, and nothing outside it', () => {
    const root = site();
    expect(fileFor(root, '/')).toEqual({ path: join(root, 'index.html'), folder: true });
    expect(fileFor(root, '/data/')).toEqual({ path: join(root, 'data', 'index.html'), folder: true });
    expect(fileFor(root, '/data/index.json?x=1')).toEqual({
      path: join(root, 'data', 'index.json'),
      folder: false,
    });
    expect(fileFor(root, '/../outside.txt')).toBeNull();
    expect(fileFor(root, '/%2e%2e/outside.txt')).toBeNull();
    expect(fileFor(root, '/data/outside.txt')).toBeNull();
    expect(fileFor(root, '/data/scenarios/')).toBeNull();
    expect(fileFor(root, '/gone.html')).toBeNull();
    expect(fileFor(root, '/%E0%A4%A')).toBeNull();
    expect(fileFor(join(root, 'gone'), '/')).toBeNull();
    expect(fileFor(root, '/.env')).toBeNull();
    expect(fileFor(root, '/index.html/')).toBeNull();
  });

  it('puts the answers bar in each page, before the body ends or at its end', () => {
    const bar = 'https://acme-answers.fly.dev/answers.js';
    expect(withBar('<body>x</BODY>', bar)).toBe(`<body>x<script src="${bar}" defer></script></BODY>`);
    expect(withBar('<p>x</p>', bar)).toBe(`<p>x</p><script src="${bar}" defer></script>`);
    expect(withBar('<p>x</p>', 'https://a.dev/"><b>')).toBe(
      '<p>x</p><script src="https://a.dev/&quot;>&lt;b>" defer></script>',
    );
    expect(withBar('<p>x</p>', undefined)).toBe('<p>x</p>');
    expect(withBar(`<body>${'İ'.repeat(8)}</body ></html>`, bar)).toBe(
      `<body>${'İ'.repeat(8)}<script src="${bar}" defer></script></body ></html>`,
    );
  });

  it('answers GET and HEAD with the type and the bar, sends a folder to its slash, and 404 or 405 otherwise', async () => {
    const at = await started(site(), 'https://acme-answers.fly.dev/answers.js');
    const page = await fetch(`${at}/`);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await page.text()).toContain('answers.js" defer></script></body>');
    const data = await fetch(`${at}/data/index.json`);
    expect(data.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await data.text()).toBe('{"ok":true}');
    expect((await fetch(`${at}/data/index.json`, { method: 'HEAD' })).status).toBe(200);
    const folder = await fetch(`${at}/data?x=1`, { redirect: 'manual' });
    expect([folder.status, folder.headers.get('location')]).toEqual([301, '/data/?x=1']);
    const doubled = await fetch(`${at}//data`, { redirect: 'manual' });
    expect(doubled.headers.get('location')).toBe('/data/');
    expect((await fetch(`${at}/gone`)).status).toBe(404);
    expect((await fetch(`${at}/data/outside.txt`)).status).toBe(404);
    expect((await fetch(`${at}/`, { method: 'POST' })).status).toBe(405);
    const svg = await fetch(`${at}/data/shot.svg`);
    expect([svg.headers.get('content-type'), svg.headers.get('content-security-policy')]).toEqual([
      'image/svg+xml',
      'sandbox',
    ]);
  });

  it('keeps answering after a file it cannot read', async () => {
    const root = site();
    writeFileSync(join(root, 'data', 'locked.json'), '{}');
    chmodSync(join(root, 'data', 'locked.json'), 0o000);
    const at = await started(root);
    expect((await fetch(`${at}/data/locked.json`)).status).toBe(500);
    expect((await fetch(`${at}/data/locked.json`, { method: 'HEAD' })).status).toBe(500);
    expect((await fetch(`${at}/`)).status).toBe(200);
  });
});
