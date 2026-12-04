import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { sha256 } from '../src/json.ts';
import { type Runner, spawnRunner } from '../src/shell.ts';
import { cli, EMPTY, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const pkg = (version: string): string =>
  `${JSON.stringify({ name: '@acme/lib', version, files: ['index.js'] }, null, 2)}\n`;
const changelog = (...versions: string[]): string =>
  `# Changelog\n\nEvery version, newest first.\n\n${versions.map((v) => `## ${v}\n\n_Released 2026-12-03._\n\n### Patch Changes\n\n- What ${v} changed.\n`).join('\n')}`;
const TOLD = 'told: { run: node told.mjs }';
const toldScript = (version: number): Record<string, string> => ({
  'told.mjs': `console.log(JSON.stringify({ v: 1, roles: [{ id: 'summary', version: ${version} }] }));\n`,
});

function library(config: string): { lib: Repo; origin: string } {
  const lib = repo({
    'package.json': pkg('1.1.0'),
    'index.js': 'export const a = 1;\n',
    'marquee.yaml': config,
    'CHANGELOG.md': changelog('1.1.0'),
  });
  repos.push(lib);
  lib.write('record.json', EMPTY);
  lib.write('.git/info/exclude', 'record.json\nrecord.json.assets/\n.marquee/\n');
  const holder = repo();
  repos.push(holder);
  const origin = join(holder.dir, 'origin.git');
  lib.git('clone', '-q', '--bare', lib.dir, origin);
  lib.git('remote', 'add', 'origin', origin);
  lib.git('fetch', '-q', 'origin');
  lib.git('branch', '-q', '--set-upstream-to=origin/main');
  return { lib, origin };
}

const released = (dir: string, yes: boolean, env: Record<string, string> = {}, run?: Runner) => {
  const said = cli(
    dir,
    ['release', '--json', '--record', 'file:record.json', ...(yes ? ['--yes'] : [])],
    { GITHUB_REPOSITORY: 'acme/lib', ...env },
    run,
  );
  const value = JSON.parse(said.out) as {
    outcome: string;
    error?: string;
    facts: Record<string, unknown>;
    refusals: { gate: string; says: string }[];
    steps: { does: string; skipped?: boolean }[];
  };
  expect(validatorFor('plan')(value), JSON.stringify(validatorFor('plan').errors?.[0])).toBe(true);
  return { code: said.code, ...value };
};

const recordOf = (dir: string) =>
  JSON.parse(readFileSync(join(dir, 'record.json'), 'utf8')) as {
    releases: { tag: string; draft: boolean; assets: { name: string }[] }[];
    deployments: { environment: string; ref: string; state: string; payload: Record<string, string> }[];
  };

describe('marquee release', () => {
  it('builds once, writes the manifest and the told diff, tags, creates the Release and records it, then has nothing left to do', () => {
    const { lib, origin } = library(`units:\n  package: { kind: npm }\n${TOLD}\n`);
    lib.commit('Told', toldScript(1));
    lib.git('push', '-q', 'origin', 'main');
    const output = join(lib.dir, '.git', 'changesets-output.jsonl');
    expect(released(lib.dir, true, { CHANGESETS_OUTPUT: output })).toMatchObject({
      code: 0,
      outcome: 'done',
    });
    lib.commit('Version Packages (main)', {
      'package.json': pkg('1.2.0'),
      'CHANGELOG.md': changelog('1.2.0', '1.1.0'),
      ...toldScript(2),
    });
    lib.git('push', '-q', 'origin', 'main');
    const planned = released(lib.dir, false);
    expect(planned.facts).toMatchObject({
      version: '1.2.0',
      release: 'v1.2.0',
      line: 'main',
      state: 'none',
      previous: 'v1.1.0',
    });
    expect(planned.steps.map((step) => step.does)).toEqual([
      'Pack package at v1.2.0: acme-lib-1.2.0.tgz',
      "Record what agents are told at v1.2.0, and compare it with v1.1.0's told.json",
      'Write manifest.json, SHA256SUMS and the release notes',
      'Tag v1.2.0',
      'Push v1.2.0',
      'Create the GitHub Release v1.2.0, marked latest',
      'Publish v1.2.0 to npm',
      'Record v1.2.0 in production',
    ]);
    expect(planned.steps[6]).toMatchObject({ skipped: true });
    expect(released(lib.dir, true, { CHANGESETS_OUTPUT: output })).toMatchObject({
      code: 0,
      outcome: 'done',
    });
    expect(execFileSync('git', ['tag', '--list', '--sort=refname'], { cwd: origin, encoding: 'utf8' })).toBe(
      'v1.1.0\nv1.2.0\n',
    );
    const record = recordOf(lib.dir);
    const release = record.releases.find((each) => each.tag === 'v1.2.0')!;
    expect(release.assets.map((asset) => asset.name).sort()).toEqual([
      'SHA256SUMS',
      'acme-lib-1.2.0.tgz',
      'manifest.json',
      'told-diff.json',
      'told.json',
    ]);
    const assets = join(lib.dir, 'record.json.assets', 'v1.2.0');
    const manifest = JSON.parse(readFileSync(join(assets, 'manifest.json'), 'utf8')) as {
      built: { artifacts: { name: string; sha256: string }[] }[];
    };
    expect(validatorFor('manifest')(manifest), JSON.stringify(validatorFor('manifest').errors?.[0])).toBe(
      true,
    );
    expect(manifest.built[0]!.artifacts[0]).toMatchObject({
      name: 'acme-lib-1.2.0.tgz',
      sha256: sha256(readFileSync(join(assets, 'acme-lib-1.2.0.tgz'))),
    });
    expect(readFileSync(join(assets, 'SHA256SUMS'), 'utf8')).toContain(
      `${sha256(readFileSync(join(assets, 'manifest.json')))}  manifest.json`,
    );
    expect(JSON.parse(readFileSync(join(assets, 'told-diff.json'), 'utf8'))).toEqual({
      v: 1,
      from: 'v1.1.0',
      added: [],
      removed: [],
      changed: [{ path: 'roles[id=summary].version', from: 1, to: 2 }],
    });
    expect(readFileSync(join(assets, '.notes.md'), 'utf8')).toBe(
      '### Patch Changes\n\n- What 1.2.0 changed.\n\n### What agents are told\n\n1 changed since v1.1.0: see `told-diff.json`.\n',
    );
    expect(record.deployments.map((each) => [each.environment, each.ref, each.state])).toEqual([
      ['production', 'v1.1.0', 'inactive'],
      ['production', 'v1.2.0', 'success'],
    ]);
    expect(record.deployments[1]!.payload).toEqual({
      release: 'v1.2.0',
      line: 'main',
      manifest: sha256(readFileSync(join(assets, 'manifest.json'))),
    });
    expect(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).tag),
    ).toEqual(['v1.1.0', 'v1.2.0']);
    expect(released(lib.dir, true)).toMatchObject({ outcome: 'nothing' });
  });

  it('releases a line beside main, not as latest, in its own production', () => {
    const { lib } = library('lines:\n  release: release/{major}.x\nunits:\n  package: { kind: npm }\n');
    released(lib.dir, true);
    lib.commit('Version Packages (main)', {
      'package.json': pkg('2.0.0'),
      'CHANGELOG.md': changelog('2.0.0', '1.1.0'),
    });
    released(lib.dir, true);
    lib.git('switch', '-q', '-c', 'release/1.x', 'v1.1.0');
    lib.commit('Version Packages (release/1.x)', {
      'package.json': pkg('1.1.1'),
      'CHANGELOG.md': changelog('1.1.1', '1.1.0'),
    });
    expect(released(lib.dir, true, { NPM_PUBLISH: 'false' })).toMatchObject({
      outcome: 'done',
      facts: { line: 'release/1.x', previous: 'v1.1.0' },
    });
    const record = recordOf(lib.dir);
    expect(
      record.deployments
        .filter((each) => each.state === 'success')
        .map((each) => [each.environment, each.ref]),
    ).toEqual([
      ['production', 'v2.0.0'],
      ['production/release-1.x', 'v1.1.1'],
    ]);
    expect(cli(lib.dir, ['status', '--json', '--record', 'file:record.json']).out).toContain(
      '"tag": "v2.0.0"',
    );
  });

  it("refuses a fix a line's production runs and main lacks, until a trailer says why it isn't needed", () => {
    const { lib } = library('lines:\n  release: release/{major}.x\nunits:\n  package: { kind: npm }\n');
    released(lib.dir, true);
    lib.git('switch', '-q', '-c', 'release/1.x', 'v1.1.0');
    const fix = lib.commit('Fix a on the line', { 'index.js': 'export const a = 2;\n' });
    lib.commit('Version Packages (release/1.x)', {
      'package.json': pkg('1.1.1'),
      'CHANGELOG.md': changelog('1.1.1', '1.1.0'),
    });
    expect(released(lib.dir, true, { NPM_PUBLISH: 'false' }).outcome).toBe('done');
    lib.git('switch', '-q', 'main');
    lib.commit('Version Packages (main)', {
      'package.json': pkg('1.2.0'),
      'CHANGELOG.md': changelog('1.2.0', '1.1.0'),
    });
    const refused = released(lib.dir, true);
    expect(refused).toMatchObject({ code: 1, outcome: 'refused' });
    expect(refused.refusals).toEqual([
      {
        gate: 'flow-back',
        says: `${fix.slice(0, 7)} "Fix a on the line" is in v1.1.1, which production/release-1.x runs, and not in this release. Port it here, or mark it with a "Marquee-Not-Needed: ${fix.slice(0, 12)} <why>" trailer.`,
      },
    ]);
    lib.commit(
      `Leave the line's fix behind\n\nMarquee-Not-Needed: ${fix.slice(0, 12)} main computes a another way`,
    );
    expect(released(lib.dir, true)).toMatchObject({ code: 0, outcome: 'done' });
    expect(readFileSync(join(lib.dir, 'record.json.assets', 'v1.2.0', '.notes.md'), 'utf8')).toContain(
      `### Not brought over\n\n- ${fix.slice(0, 12)} "Fix a on the line": main computes a another way`,
    );
  });

  it('refuses a version tagged on another line, a missing changelog section, and a unit it cannot release yet', () => {
    const { lib } = library('units:\n  package: { kind: npm }\n  api: { kind: image, build: ./build.sh }\n');
    lib.git('switch', '-q', '-c', 'other');
    lib.commit('Elsewhere');
    lib.git('tag', '-a', 'v1.1.0', '-m', 'x');
    lib.git('switch', '-q', 'main');
    lib.commit('No section', { 'CHANGELOG.md': '# Changelog\n' });
    const refused = released(lib.dir, true);
    expect(refused).toMatchObject({ code: 1, outcome: 'refused' });
    expect(refused.refusals.map((each) => each.says)).toEqual([
      "v1.1.0 already exists on another line, so main can't release 1.1.0: give it the next version with a changeset.",
      'CHANGELOG.md has no section for 1.1.0: run the version step first.',
      'Unit `api` is a `image` unit, which Marquee releases from 0.4.0.',
    ]);
  });

  it('stops before anything is tagged when a release gate refuses', () => {
    const { lib, origin } = library(
      `units:\n  package: { kind: npm }\ngates:\n  stories: { at: [release], run: "node -e 'console.log(JSON.stringify({ ok: false }))'" }\n`,
    );
    const said = released(lib.dir, true);
    expect(said).toMatchObject({ code: 1, outcome: 'failed' });
    expect(said.error).toBe(
      'Step 1 failed: the gate stories refused: It exited with 0, and its JSON says "ok": false.',
    );
    expect(execFileSync('git', ['tag', '--list'], { cwd: origin, encoding: 'utf8' })).toBe('');
    expect(recordOf(lib.dir).releases).toEqual([]);
  });

  it('keeps a unit none of whose paths changed, from the release that built it', () => {
    const { lib } = library(
      'units:\n  package: { kind: npm }\n  assets: { kind: files, paths: [assets], out: assets }\n',
    );
    lib.commit('Assets', { 'assets/logo.txt': 'logo\n' });
    released(lib.dir, true);
    lib.commit('Version Packages (main)', {
      'package.json': pkg('1.2.0'),
      'CHANGELOG.md': changelog('1.2.0', '1.1.0'),
    });
    const planned = released(lib.dir, false);
    expect(planned.steps[1]!.does).toBe('Keep assets from v1.1.0: none of its paths changed since v1.1.0');
    released(lib.dir, true);
    const manifest = JSON.parse(
      readFileSync(join(lib.dir, 'record.json.assets', 'v1.2.0', 'manifest.json'), 'utf8'),
    ) as { kept: unknown[] };
    expect(manifest.kept).toEqual([{ unit: 'assets', kind: 'files', from: 'v1.1.0' }]);
  });

  it('refuses a family dependency that is a snapshot or has no published Release', () => {
    const { lib } = library(
      'units:\n  package: { kind: npm }\nfamily:\n  - { package: "@acme/ui", repository: acme/ui }\n  - { package: "@acme/kit", repository: acme/kit }\n',
    );
    for (const [name, version] of [
      ['ui', '1.4.2'],
      ['kit', '0.0.0-snapshot-20261203'],
    ] as const) {
      mkdirSync(join(lib.dir, 'node_modules', '@acme', name), { recursive: true });
      lib.write(
        `node_modules/@acme/${name}/package.json`,
        JSON.stringify({ name: `@acme/${name}`, version }),
      );
    }
    const gh: Runner = (program, args, options) =>
      program === 'gh'
        ? { status: 0, stdout: args[1] === 'repos/acme/ui/releases/tags/v1.4.2' ? 'false\n' : '', stderr: '' }
        : spawnRunner(program, args, options);
    expect(released(lib.dir, false, {}, gh).refusals).toEqual([
      {
        gate: 'family',
        says: '@acme/kit 0.0.0-snapshot-20261203 is a snapshot: release @acme/kit first, then depend on that release.',
      },
    ]);
    expect(existsSync(join(lib.dir, 'record.json'))).toBe(true);
  });
});
