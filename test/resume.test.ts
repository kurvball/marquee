import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type Runner, spawnRunner } from '../src/shell.ts';
import { cli, EMPTY, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const pkg = (version: string, extra: object = {}): string =>
  `${JSON.stringify({ name: '@acme/lib', version, files: ['index.js'], ...extra }, null, 2)}\n`;
const changelog = (version: string): string =>
  `# Changelog\n\nIntro.\n\n## ${version}\n\n- What ${version} changed.\n`;

function library(
  config = 'units:\n  package: { kind: npm }\n',
  extra: object = {},
): { lib: Repo; origin: string } {
  const lib = repo({
    'package.json': pkg('1.1.0', extra),
    'index.js': 'export const a = 1;\n',
    'marquee.yaml': config,
    'CHANGELOG.md': changelog('1.1.0'),
  });
  repos.push(lib);
  lib.write('.git/info/exclude', 'record.json\nrecord.json.assets/\n.marquee/\n');
  lib.write('record.json', EMPTY);
  const holder = repo();
  repos.push(holder);
  const origin = join(holder.dir, 'origin.git');
  lib.git('clone', '-q', '--bare', lib.dir, origin);
  lib.git('remote', 'add', 'origin', origin);
  lib.git('fetch', '-q', 'origin');
  return { lib, origin };
}

const run = (dir: string, yes: boolean, env: Record<string, string> = {}, runner?: Runner) => {
  const said = cli(
    dir,
    ['release', '--json', '--record', 'file:record.json', ...(yes ? ['--yes'] : [])],
    { GITHUB_REPOSITORY: 'acme/lib', ...env },
    runner,
  );
  return {
    code: said.code,
    ...(JSON.parse(said.out) as {
      outcome: string;
      refusals: { gate: string; says: string }[];
      steps: { does: string; note?: string; result?: string }[];
    }),
  };
};

const recordOf = (dir: string) =>
  JSON.parse(readFileSync(join(dir, 'record.json'), 'utf8')) as {
    releases: { tag: string }[];
    deployments: { ref: string; state: string; id: string }[];
  };

describe('a release that stopped halfway', () => {
  it('finishes from a fresh checkout after the tag was pushed but before the Release', () => {
    const { lib } = library();
    lib.git('tag', '-a', 'v1.1.0', '-m', 'x');
    lib.git('push', '-q', 'origin', 'v1.1.0');
    const planned = run(lib.dir, false);
    expect(planned.steps.map((step) => step.does)).toEqual([
      'Pack package at v1.1.0: acme-lib-1.1.0.tgz',
      'Write manifest.json, SHA256SUMS and the release notes',
      'Create the GitHub Release v1.1.0, marked latest',
      'Publish v1.1.0 to npm',
      'Record v1.1.0 in production',
    ]);
    expect(run(lib.dir, true)).toMatchObject({ code: 0, outcome: 'done' });
    expect(recordOf(lib.dir).releases.map((each) => each.tag)).toEqual(['v1.1.0']);
  });

  it('records only the Deployment when the Release is there, and reuses one a stopped run left pending', () => {
    const { lib } = library();
    run(lib.dir, true);
    const record = recordOf(lib.dir);
    record.deployments = [{ ...record.deployments[0]!, state: 'pending' }];
    lib.write('record.json', JSON.stringify(record));
    expect(run(lib.dir, false).steps.map((step) => step.does)).toEqual([
      'Publish v1.1.0 to npm',
      'Record v1.1.0 in production',
    ]);
    run(lib.dir, true);
    expect(recordOf(lib.dir).deployments.map((each) => [each.id, each.state])).toEqual([['1', 'success']]);
  });

  it('refuses to build anything but the commit the tag names, or a checkout with changes', () => {
    const { lib } = library();
    lib.git('tag', '-a', 'v1.1.0', '-m', 'x');
    lib.commit('Later work');
    expect(run(lib.dir, false).refusals.map((each) => each.gate)).toEqual(['release']);
    lib.git('checkout', '-q', 'v1.1.0');
    lib.write('index.js', 'export const a = 2;\n');
    expect(run(lib.dir, false).refusals[0]!.says).toBe(
      'The checkout has uncommitted changes, which a build would carry: commit or stash them first.',
    );
  });
});

describe('npm', () => {
  const NOTICES = [
    'npm notice Publishing to https://registry.npmjs.org/ with tag latest and public access',
    'npm notice publish Provenance statement published to transparency log: https://search.sigstore.dev/?logIndex=1',
    '',
  ].join('\n');
  const TRUSTED = { NPM_PUBLISH: 'true', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.actions.example/' };
  const npm =
    (calls: string[], published: boolean, version = '11.21.3'): Runner =>
    (program, args, options) => {
      if (program !== 'npm') return spawnRunner(program, args, options);
      if (args[0] === '--version') return { status: 0, stdout: `${version}\n`, stderr: '' };
      if (args[0] === 'view' || args[0] === 'publish')
        calls.push(args.join(' ').replace(/\/[^ ]*\/(acme-lib-[^ ]*\.tgz)/, '<work>/$1'));
      if (args[0] === 'view') return { status: 0, stdout: published ? '1.1.0\n' : '', stderr: '' };
      if (args[0] === 'publish') return { status: 0, stdout: '+ @acme/lib@1.1.0\n', stderr: NOTICES };
      return spawnRunner(program, args, options);
    };

  it('publishes the tarball the release built, under latest on main', () => {
    const { lib } = library();
    const calls: string[] = [];
    const done = run(lib.dir, true, TRUSTED, npm(calls, false));
    expect(done).toMatchObject({ outcome: 'done' });
    expect(calls).toEqual([
      'view @acme/lib@1.1.0 version',
      'publish <work>/acme-lib-1.1.0.tgz --tag latest --access public',
    ]);
    expect(done.steps.find((step) => step.does.startsWith('Publish'))?.result).toBe(
      `${NOTICES}+ @acme/lib@1.1.0`,
    );
  });

  it('downloads that tarball from the Release, checked against SHA256SUMS, when only npm is left', () => {
    const { lib } = library();
    run(lib.dir, true);
    execFileSync('rm', ['-rf', join(lib.dir, '.marquee')]);
    const calls: string[] = [];
    const planned = run(lib.dir, false, TRUSTED, npm(calls, false));
    expect(planned.steps.map((step) => step.does)).toEqual([
      "Download acme-lib-1.1.0.tgz from v1.1.0's Release, and check it against its SHA256SUMS",
      'Publish v1.1.0 to npm under the dist-tag latest',
    ]);
    expect(run(lib.dir, true, TRUSTED, npm(calls, false))).toMatchObject({ outcome: 'done' });
    expect(calls.at(-1)).toBe('publish <work>/acme-lib-1.1.0.tgz --tag latest --access public');
  });

  it('refuses to publish a private package', () => {
    const { lib } = library('units:\n  package: { kind: npm }\n', { private: true });
    expect(run(lib.dir, false, TRUSTED, npm([], false)).refusals).toEqual([
      {
        gate: 'npm',
        says: 'NPM_PUBLISH is on, but package.json says "private": true: take it out to publish.',
      },
    ]);
  });

  it("publishes through npm's trusted publishing, or a token, and refuses a job with neither or an old npm", () => {
    const { lib } = library();
    const notes = (env: Record<string, string>, version?: string) =>
      run(lib.dir, false, env, npm([], false, version)).steps.find((step) => step.does.startsWith('Publish'))
        ?.note;
    expect(notes(TRUSTED)).toBe(
      "Through npm's trusted publishing, with this workflow's own identity and no stored token. npm adds provenance when the repository is public.",
    );
    expect(notes({ NPM_PUBLISH: 'true', NODE_AUTH_TOKEN: 'a token' })).toContain(
      'With the token in NODE_AUTH_TOKEN.',
    );
    expect(run(lib.dir, false, { NPM_PUBLISH: 'true' }, npm([], false)).refusals).toEqual([
      {
        gate: 'npm',
        says: "NPM_PUBLISH is on, and this job has neither npm's trusted publishing (the workflow's `id-token: write`) nor a token in NODE_AUTH_TOKEN.",
      },
    ]);
    expect(run(lib.dir, false, TRUSTED, npm([], false, '10.9.2')).refusals).toEqual([
      {
        gate: 'npm',
        says: "npm's trusted publishing needs npm 11.5.1 or later, and this job has 10.9.2: install a newer one before the release.",
      },
    ]);
    const selfHosted = { RUNNER_ENVIRONMENT: 'self-hosted' };
    expect(run(lib.dir, false, { ...TRUSTED, ...selfHosted }, npm([], false)).refusals).toEqual([
      {
        gate: 'npm',
        says: "NPM_PUBLISH is on, and npm's trusted publishing works only on GitHub-hosted runners, but this job runs on a self-hosted one: run it on a hosted runner, or publish with a token in NODE_AUTH_TOKEN.",
      },
    ]);
    expect(notes({ ...TRUSTED, ...selfHosted, NODE_AUTH_TOKEN: 'a token' })).toContain(
      'With the token in NODE_AUTH_TOKEN.',
    );
  });
});

describe('keeping a unit', () => {
  it('builds it when the release before has no manifest that holds it', () => {
    const { lib } = library(
      'units:\n  package: { kind: npm }\n  assets: { kind: files, paths: [assets], out: assets }\n',
    );
    lib.commit('Assets', { 'assets/logo.txt': 'logo\n' });
    lib.git('tag', '-a', 'v1.0.0', '-m', 'a release made before Marquee');
    lib.commit('Version Packages (main)', { 'package.json': pkg('1.1.0') });
    expect(run(lib.dir, false).steps[1]!.does).toBe('Build assets at v1.1.0');
  });
});

describe('a draft Release left over', () => {
  it('is refused for a library, with how to clear it, instead of counting as released', () => {
    const { lib } = library();
    lib.write(
      'record.json',
      JSON.stringify({
        v: 1,
        deployments: [],
        releases: [
          {
            tag: 'v1.1.0',
            draft: true,
            prerelease: false,
            createdAt: '2026-12-03T00:00:00Z',
            publishedAt: null,
            assets: [],
          },
        ],
      }),
    );
    expect(run(lib.dir, false).refusals).toEqual([
      {
        gate: 'release',
        says: 'A draft Release v1.1.0 is left over from a run that stopped before publishing it: delete it (gh release delete v1.1.0) and run again.',
      },
    ]);
  });
});
