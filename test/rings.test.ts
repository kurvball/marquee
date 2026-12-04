import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { contextFor } from '../src/context.ts';
import { openLines, productionOf } from '../src/rings.ts';
import { packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

function library(): Repo {
  const lib = repo({
    'package.json': packageJson('1.0.0'),
    'marquee.yaml': 'lines:\n  release: release/{major}.x\nunits:\n  package: { kind: npm }\n',
  });
  repos.push(lib);
  lib.git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
  lib.git('branch', 'release/1.x');
  lib.commit('A major change', { 'package.json': packageJson('2.0.0') });
  lib.git('tag', '-a', 'v2.0.0', '-m', 'v2.0.0');
  lib.git('switch', '-q', 'release/1.x');
  lib.commit('Fix a bug', { 'package.json': packageJson('1.0.1') });
  lib.git('tag', '-a', 'v1.0.1', '-m', 'v1.0.1');
  lib.git('switch', '-q', 'main');
  return lib;
}

const deployment = (id: number, environment: string, ref: string, at: string, state = 'success') => ({
  id: String(id),
  environment,
  ref,
  task: 'marquee:promote',
  payload: {},
  createdAt: at,
  creator: 'owner',
  state,
});

describe('production per line', () => {
  it("reads main's production even when a 1.x patch was recorded after 2.0.0", () => {
    const lib = library();
    writeFileSync(
      join(lib.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        releases: [],
        deployments: [
          deployment(1, 'production', 'v1.0.0', '2026-12-01T00:00:00Z', 'inactive'),
          deployment(2, 'production', 'v2.0.0', '2026-12-02T00:00:00Z'),
          deployment(3, 'production/release-1.x', 'v1.0.1', '2026-12-03T00:00:00Z'),
        ],
      }),
    );
    const ctx = contextFor({ cwd: lib.dir, record: 'file:record.json', env: {} });
    expect(productionOf(ctx)).toEqual({
      tag: 'v2.0.0',
      source: 'deployment',
      environment: 'production',
      deployment: '2',
    });
    expect(openLines(ctx)).toEqual([
      {
        name: 'release/1.x',
        ref: 'refs/heads/release/1.x',
        latest: 'v1.0.1',
        environment: 'production/release-1.x',
        runsIn: ['production/release-1.x'],
      },
    ]);
  });

  it('falls back to the latest Release, then the highest tag on main, then nothing', () => {
    const lib = library();
    writeFileSync(
      join(lib.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        releases: [
          {
            tag: 'v1.0.0',
            draft: false,
            prerelease: false,
            createdAt: '2026-12-01T00:00:00Z',
            publishedAt: '2026-12-01T00:00:00Z',
            assets: [],
          },
        ],
        deployments: [],
      }),
    );
    expect(productionOf(contextFor({ cwd: lib.dir, record: 'file:record.json', env: {} }))).toMatchObject({
      tag: 'v1.0.0',
      source: 'release',
    });
    expect(productionOf(contextFor({ cwd: lib.dir, record: 'file:none.json', env: {} }))).toMatchObject({
      tag: 'v2.0.0',
      source: 'tag',
    });
    const empty = repo({ 'package.json': packageJson('0.1.0'), 'marquee.yaml': '' });
    repos.push(empty);
    expect(productionOf(contextFor({ cwd: empty.dir, record: 'file:none.json', env: {} }))).toMatchObject({
      tag: null,
      source: 'none',
    });
  });

  it('says a line no ring runs, and an app ring per environment', () => {
    const app = repo({
      'package.json': packageJson('0.4.2'),
      'marquee.yaml':
        "lines: { release: 'release/{major}.{minor}' }\nrings:\n  staging: {}\n  production: { after: staging }\n",
    });
    repos.push(app);
    app.git('tag', '-a', 'v0.4.2', '-m', 'v0.4.2');
    app.git('branch', 'release/0.4');
    writeFileSync(
      join(app.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        releases: [],
        deployments: [deployment(1, 'staging', 'v0.4.2', '2026-12-01T00:00:00Z')],
      }),
    );
    const ctx = contextFor({ cwd: app.dir, record: 'file:record.json', env: {} });
    expect(productionOf(ctx)).toMatchObject({ tag: 'v0.4.2', source: 'tag', environment: 'production' });
    expect(openLines(ctx)).toEqual([
      {
        name: 'release/0.4',
        ref: 'refs/heads/release/0.4',
        latest: 'v0.4.2',
        environment: null,
        runsIn: ['staging'],
      },
    ]);
  });
});
