import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { spawnRunner } from '../src/shell.ts';
import { cli, packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

function site(folder: string, name: string, page: string): void {
  const inside = join(folder, `${name}.src`);
  mkdirSync(inside, { recursive: true });
  writeFileSync(join(inside, 'index.html'), page);
  execFileSync('tar', ['-czf', join(folder, name), '-C', inside, '.']);
}

describe('marquee docs', () => {
  it('serves / from the release that built the docs when the latest kept them, sets the domain with DOCS_PAGES on, and refuses an empty root', () => {
    const lib = repo({
      'package.json': packageJson('1.1.0'),
      'marquee.yaml':
        'units:\n  docs: { kind: pages, build: x, out: dist, domain: lib.acme.dev, paths: [docs] }\n',
    });
    repos.push(lib);
    for (const tag of ['v1.0.0', 'v1.1.0']) lib.git('tag', '-a', tag, '-m', tag);
    const a = join(lib.dir, 'record.json.assets', 'v1.0.0');
    const b = join(lib.dir, 'record.json.assets', 'v1.1.0');
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    site(a, 'docs-site.tar.gz', 'v1.0.0 docs');
    writeFileSync(
      join(b, 'manifest.json'),
      JSON.stringify({ kept: [{ unit: 'docs', kind: 'pages', from: 'v1.0.0' }] }),
    );
    const at = (tag: string, day: string, assets: string[]) => ({
      tag,
      draft: false,
      prerelease: false,
      createdAt: day,
      publishedAt: day,
      assets: assets.map((name) => ({ name, size: 1 })),
    });
    writeFileSync(
      join(lib.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        deployments: [],
        releases: [
          at('v1.0.0', '2026-11-01T00:00:00Z', ['docs-site.tar.gz']),
          at('v1.1.0', '2026-12-01T00:00:00Z', ['manifest.json']),
        ],
      }),
    );
    const calls: string[] = [];
    const gh = (program: string, args: readonly string[], options?: object) => {
      if (program === 'gh') {
        calls.push(args.join(' '));
        return { status: 0, stdout: '', stderr: '' };
      }
      return spawnRunner(program, args, options);
    };
    const said = cli(
      lib.dir,
      ['docs', '--yes', '--out', '_site', '--record', 'file:record.json'],
      { DOCS_PAGES: 'true', GITHUB_REPOSITORY: 'acme/lib' },
      gh,
    );
    expect(said.code).toBe(0);
    expect(said.out).toContain("Serve v1.0.0's docs-site.tar.gz at /");
    expect(readFileSync(join(lib.dir, '_site', 'index.html'), 'utf8')).toBe('v1.0.0 docs');
    expect(calls).toEqual(['api -X PUT repos/acme/lib/pages -f cname=lib.acme.dev -F https_enforced=true']);
    writeFileSync(
      join(lib.dir, 'record.json'),
      JSON.stringify({ v: 1, deployments: [], releases: [at('v1.1.0', '2026-12-01T00:00:00Z', [])] }),
    );
    expect(cli(lib.dir, ['docs', '--record', 'file:record.json']).out).toContain(
      'docs: v1.1.0 has no docs-site.tar.gz',
    );
  });

  it('serves the release production runs at /, and the last release of each older major at /v<major>/', () => {
    const lib = repo({
      'package.json': packageJson('2.1.0'),
      'marquee.yaml': 'units:\n  docs: { kind: pages, build: x, out: dist, domain: lib.acme.dev }\n',
    });
    repos.push(lib);
    for (const tag of ['v1.3.0', 'v1.4.0', 'v2.1.0']) lib.git('tag', '-a', tag, '-m', tag);
    const release = (tag: string, at: string, assets: string[]) => {
      const folder = join(lib.dir, 'record.json.assets', tag);
      mkdirSync(folder, { recursive: true });
      for (const name of assets) site(folder, name, `${tag} ${name}`);
      return {
        tag,
        draft: false,
        prerelease: false,
        createdAt: at,
        publishedAt: at,
        assets: assets.map((name) => ({ name, size: 1 })),
      };
    };
    writeFileSync(
      join(lib.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        deployments: [],
        releases: [
          release('v1.3.0', '2026-10-01T00:00:00Z', []),
          release('v1.4.0', '2026-11-01T00:00:00Z', ['docs-site.tar.gz', 'docs-site-v1.tar.gz']),
          release('v2.1.0', '2026-12-01T00:00:00Z', ['docs-site.tar.gz', 'docs-site-v2.tar.gz']),
        ],
      }),
    );
    const planned = cli(lib.dir, ['docs', '--record', 'file:record.json']);
    expect(planned.out).toContain(" 2. Serve v2.1.0's docs-site.tar.gz at /\n");
    expect(planned.out).toContain(" 3. Serve v1.4.0's docs-site-v1.tar.gz at /v1/\n");
    expect(planned.out).toContain(
      ' 4. Serve the site at lib.acme.dev, over HTTPS\n    PUT repos/<repository>/pages (cname lib.acme.dev, https_enforced true)\n    Skipped: the DOCS_PAGES switch is off.',
    );
    expect(cli(lib.dir, ['docs', '--yes', '--out', '_site', '--record', 'file:record.json']).code).toBe(0);
    expect(readFileSync(join(lib.dir, '_site', 'index.html'), 'utf8')).toBe('v2.1.0 docs-site.tar.gz');
    expect(readFileSync(join(lib.dir, '_site', 'v1', 'index.html'), 'utf8')).toBe(
      'v1.4.0 docs-site-v1.tar.gz',
    );
  });
});
