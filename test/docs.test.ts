import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
