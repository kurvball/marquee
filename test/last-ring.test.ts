import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Runner, spawnRunner } from '../src/shell.ts';
import { cli, EMPTY, packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
const folders: string[] = [];
afterEach(() => {
  repos.splice(0).forEach((each) => each.remove());
  folders.splice(0).forEach((each) => rmSync(each, { recursive: true, force: true }));
});

interface Said {
  readonly code: number;
  readonly outcome: string;
  readonly error?: string;
  readonly refusals: { gate: string; says: string }[];
  readonly steps: { does: string; note?: string; result?: string }[];
}

function npmCalls(): { calls: string[][]; run: Runner } {
  const calls: string[][] = [];
  return {
    calls,
    run: (program, args, options) => {
      if (program !== 'npm') return spawnRunner(program, args, options);
      calls.push([...args]);
      return { status: 0, stdout: '', stderr: '' };
    },
  };
}

const said = (dir: string, args: string[], env: Record<string, string>, run?: Runner): Said => {
  const out = cli(dir, [...args, '--json', '--record', 'file:record.json'], env, run);
  return { code: out.code, ...(JSON.parse(out.out) as Omit<Said, 'code'>) };
};

const deployment = (id: number, environment: string, ref: string, at: string, state = 'success') => ({
  id: String(id),
  environment,
  ref,
  task: 'marquee:promote',
  payload: { release: ref, line: 'main' },
  createdAt: at,
  creator: 'acme-owner',
  state,
});

function ringed(): Repo {
  const lib = repo({
    'package.json': packageJson('1.0.0'),
    'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n\n- First.\n',
    'marquee.yaml': [
      'units:',
      '  package: { kind: npm }',
      "  docs: { kind: pages, build: 'node -e 0', out: site }",
      'rings:',
      '  staging: {}',
      '  production: { after: staging }',
      '',
    ].join('\n'),
  });
  repos.push(lib);
  lib.git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
  const tarball = 'a tarball';
  const sum = createHash('sha256').update(tarball).digest('hex');
  lib.write('record.json.assets/v1.0.0/acme-lib-1.0.0.tgz', tarball);
  lib.write('record.json.assets/v1.0.0/SHA256SUMS', `${sum}  acme-lib-1.0.0.tgz\n`);
  lib.write(
    'record.json',
    JSON.stringify({
      v: 1,
      releases: [
        {
          tag: 'v1.0.0',
          draft: true,
          prerelease: false,
          createdAt: '2026-12-04T00:00:00Z',
          publishedAt: null,
          assets: [
            { name: 'acme-lib-1.0.0.tgz', size: tarball.length },
            { name: 'SHA256SUMS', size: 84 },
          ],
        },
      ],
      deployments: [deployment(1, 'staging', 'v1.0.0', '2026-12-04T00:01:00Z')],
    }),
  );
  return lib;
}

describe('the last ring', () => {
  it('publishes to npm the tarball its Release holds, checked against SHA256SUMS, and refuses with no way to sign in', () => {
    const lib = ringed();
    expect(
      said(lib.dir, ['promote', 'v1.0.0', 'production'], { NPM_PUBLISH: 'true' }).refusals,
    ).toContainEqual({
      gate: 'npm',
      says: "NPM_PUBLISH is on, and this job has neither npm's trusted publishing (the workflow's `id-token: write`) nor a token in NODE_AUTH_TOKEN.",
    });
    const npm = npmCalls();
    const env = { NPM_PUBLISH: 'true', NODE_AUTH_TOKEN: 'a token', DOCS_PAGES: 'true' };
    const done = said(lib.dir, ['promote', 'v1.0.0', 'production', '--yes'], env, npm.run);
    expect(done).toMatchObject({ code: 0, outcome: 'done' });
    expect(done.steps.map((step) => step.does)).toEqual([
      "Download acme-lib-1.0.0.tgz from v1.0.0's Release, and check it against its SHA256SUMS",
      'Publish v1.0.0 to npm under the dist-tag latest',
      'Deploy the docs built at v1.0.0 to GitHub Pages',
      'Publish the GitHub Release v1.0.0, marked latest',
      expect.stringContaining('Record v1.0.0 in production') as unknown as string,
    ]);
    expect(npm.calls).toEqual([
      ['view', '@acme/lib@1.0.0', 'version'],
      [
        'publish',
        join(lib.dir, '.marquee', 'out', 'v1.0.0', 'acme-lib-1.0.0.tgz'),
        '--tag',
        'latest',
        '--access',
        'public',
      ],
    ]);
    const docs = cli(lib.dir, ['promote', 'v1.0.0', 'production', '--record', 'file:record.json'], env).out;
    expect(docs).not.toContain('Deploy the docs built at v1.0.0');
  });

  it('says the docs workflow deploys the docs, and refuses a tarball the release did not build', () => {
    const lib = ringed();
    const planned = cli(lib.dir, ['promote', 'v1.0.0', 'production', '--record', 'file:record.json'], {
      NPM_PUBLISH: 'true',
      NODE_AUTH_TOKEN: 'a token',
      DOCS_PAGES: 'true',
    }).out;
    expect(planned).toContain(
      'Skipped: marquee-docs.yml deploys them: call it with ref v1.0.0 after this promotion.',
    );
    lib.write('record.json.assets/v1.0.0/acme-lib-1.0.0.tgz', 'another tarball');
    const npm = npmCalls();
    const failed = said(
      lib.dir,
      ['promote', 'v1.0.0', 'production', '--yes'],
      { NPM_PUBLISH: 'true', NODE_AUTH_TOKEN: 'a token' },
      npm.run,
    );
    expect(failed).toMatchObject({ code: 1, outcome: 'failed' });
    expect(failed.error).toContain("acme-lib-1.0.0.tgz doesn't match v1.0.0's SHA256SUMS");
    expect(npm.calls).toEqual([['view', '@acme/lib@1.0.0', 'version']]);
  });
});

describe('the last ring, again', () => {
  it('skips npm when it already holds the version, and refuses a private package', () => {
    const lib = ringed();
    const calls: string[][] = [];
    const held: Runner = (program, args, options) => {
      if (program !== 'npm') return spawnRunner(program, args, options);
      calls.push([...args]);
      return { status: 0, stdout: args[0] === 'view' ? '1.0.0\n' : '', stderr: '' };
    };
    const env = { NPM_PUBLISH: 'true', NODE_AUTH_TOKEN: 'a token' };
    expect(
      cli(lib.dir, ['promote', 'v1.0.0', 'production', '--record', 'file:record.json'], env, held).out,
    ).toContain('Skipped: npm already holds @acme/lib@1.0.0.');
    calls.length = 0;
    const done = said(lib.dir, ['promote', 'v1.0.0', 'production', '--yes'], env, held);
    expect(done).toMatchObject({ code: 0, outcome: 'done' });
    expect(calls).toEqual([['view', '@acme/lib@1.0.0', 'version']]);
    const hidden = ringed();
    hidden.write('package.json', JSON.stringify({ name: '@acme/lib', version: '1.0.0', private: true }));
    expect(
      said(hidden.dir, ['promote', 'v1.0.0', 'production'], env, npmCalls().run).refusals,
    ).toContainEqual({
      gate: 'npm',
      says: 'NPM_PUBLISH is on, but package.json says "private": true: take it out to publish.',
    });
  });
});

describe('rollback and resume, with npm', () => {
  it("points the dist-tag back through npm itself, so the job's token reaches it", () => {
    const lib = repo({
      'package.json': packageJson('1.1.0'),
      'marquee.yaml': 'units:\n  package: { kind: npm }\n',
    });
    repos.push(lib);
    lib.write(
      'record.json',
      JSON.stringify({
        v: 1,
        releases: [],
        deployments: [
          deployment(1, 'production', 'v1.0.0', '2026-12-01T00:00:00Z', 'inactive'),
          deployment(2, 'production', 'v1.1.0', '2026-12-02T00:00:00Z'),
        ],
      }),
    );
    expect(said(lib.dir, ['rollback', 'production'], { NPM_PUBLISH: 'true' }).refusals).toContainEqual({
      gate: 'npm',
      says: 'NPM_PUBLISH is on, and moving a dist-tag needs a token in NODE_AUTH_TOKEN: trusted publishing covers only publishing.',
    });
    const npm = npmCalls();
    const back = said(
      lib.dir,
      ['rollback', 'production', '--yes'],
      { NPM_PUBLISH: 'true', NODE_AUTH_TOKEN: 'a token' },
      npm.run,
    );
    expect(back).toMatchObject({ code: 0, outcome: 'done' });
    expect(npm.calls).toEqual([['dist-tag', 'add', '@acme/lib@1.0.0', 'latest']]);
  });

  it('pushes a tag again when an earlier run made it here but never pushed it', () => {
    const origin = mkdtempSync(join(tmpdir(), 'marquee-origin-'));
    folders.push(origin);
    const lib = repo({
      'package.json': packageJson('1.0.0'),
      'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n\n- First.\n',
      'marquee.yaml': 'units:\n  package: { kind: npm }\n',
    });
    repos.push(lib);
    lib.write('record.json', EMPTY);
    execFileSync('git', ['init', '-q', '--bare', origin]);
    lib.git('remote', 'add', 'origin', origin);
    lib.git('push', '-q', 'origin', 'main');
    lib.git('tag', '-a', 'v1.0.0', '-m', '@acme/lib 1.0.0');
    const plan = said(lib.dir, ['release'], {});
    expect(plan.steps.map((step) => step.does)).toContain('Push v1.0.0');
    expect(plan.steps.map((step) => step.does)).not.toContain('Tag v1.0.0');
    lib.git('push', '-q', 'origin', 'refs/tags/v1.0.0');
    expect(said(lib.dir, ['release'], {}).steps.map((step) => step.does)).not.toContain('Push v1.0.0');
    lib.git('remote', 'set-url', 'origin', join(origin, 'gone'));
    const unknown = said(lib.dir, ['release'], {}).steps.find((step) => step.does === 'Push v1.0.0');
    expect(unknown?.note).toBe(
      "origin didn't say whether it holds v1.0.0, so the tag is pushed again; the same tag changes nothing.",
    );
  });
});
