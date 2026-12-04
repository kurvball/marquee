import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { shortened } from '../src/pieces/gates.ts';
import { type Runner, spawnRunner } from '../src/shell.ts';
import { cli, EMPTY, packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const hash = (word: string): string => createHash('sha256').update(word).digest('hex');
const PLANTED = 'zorblaxian';

function project(config: string, files: Record<string, string> = {}): Repo {
  const made = repo({
    'package.json': packageJson('1.2.0'),
    'marquee.yaml': config,
    'record.json': EMPTY,
    ...files,
  });
  repos.push(made);
  made.git('branch', 'base');
  return made;
}

const faking =
  (answers: Record<string, { status: number; stdout?: string; stderr?: string }>): Runner =>
  (program, args, options) => {
    const key = [program, ...args].join(' ');
    const found = Object.entries(answers).find(([start]) => key.startsWith(start));
    if (found)
      return { status: found[1].status, stdout: found[1].stdout ?? '', stderr: found[1].stderr ?? '' };
    return spawnRunner(program, args, options);
  };

function checked(dir: string, args: string[], env: Record<string, string> = {}, run?: Runner) {
  const said = cli(
    dir,
    ['check', '--json', '--record', 'file:record.json', '--base', 'base', ...args],
    env,
    run,
  );
  const value = JSON.parse(said.out) as {
    ok: boolean;
    gates: { gate: string; ok: boolean; says: string; summary: string; json?: unknown }[];
  };
  expect(validatorFor('check')(value), JSON.stringify(validatorFor('check').errors)).toBe(true);
  const gates = value.gates.map(({ summary, ...gate }) =>
    summary === shortened(gate.says) ? gate : { ...gate, summary },
  );
  return { code: said.code, ...value, gates };
}

describe('marquee check at pr', () => {
  it("keeps the job's npm user config, which reads its token, from a configured command", () => {
    const lib = project(
      `gates:\n  peek: { at: [pr], run: "node -e 'console.log(JSON.stringify({ ok: true, config: process.env.NPM_CONFIG_USERCONFIG ?? null }))'" }\n`,
    );
    process.env.NPM_CONFIG_USERCONFIG = '/runner/_temp/.npmrc';
    try {
      expect(checked(lib.dir, []).gates[0]!.json).toEqual({ ok: true, config: null });
    } finally {
      delete process.env.NPM_CONFIG_USERCONFIG;
    }
  });

  it("withholds the job's tokens from a configured command", () => {
    const lib = project(
      `gates:\n  peek: { at: [pr], run: "node -e 'console.log(JSON.stringify({ ok: true, token: process.env.GH_TOKEN ?? null }))'" }\n`,
    );
    process.env.GH_TOKEN = 'a token the gate must not see';
    try {
      expect(checked(lib.dir, []).gates[0]!.json).toEqual({ ok: true, token: null });
    } finally {
      delete process.env.GH_TOKEN;
    }
  });

  it("runs a gate with the project's own node_modules/.bin first on PATH, as a package script does", () => {
    const lib = project("gates:\n  local: { at: [pr], run: 'project-gate --json' }\n");
    lib.write('node_modules/.bin/project-gate', '#!/bin/sh\necho \'{"ok": true, "from": "node_modules"}\'\n');
    execFileSync('chmod', ['+x', join(lib.dir, 'node_modules/.bin/project-gate')]);
    expect(checked(lib.dir, []).gates).toEqual([
      {
        gate: 'local',
        ok: true,
        says: 'It passed.',
        command: 'project-gate --json',
        exit: 0,
        json: { ok: true, from: 'node_modules' },
      },
    ]);
  });

  it('finds a reserved name in a file, a commit and a pull request, by hash only', () => {
    const lib = project(`names:\n  reserved: ['${hash(PLANTED)}']\n`);
    expect(checked(lib.dir, []).gates).toEqual([
      { gate: 'names', ok: true, says: expect.stringContaining('No reserved names') },
    ]);
    lib.commit(`Mention ${PLANTED[0]!.toUpperCase()}${PLANTED.slice(1)}`);
    const commit = checked(lib.dir, []);
    expect(commit).toMatchObject({ code: 1, ok: false });
    expect(commit.gates[0]!.says).toMatch(
      /^commit [0-9a-f]{7} message:1:\d+ uses a name reserved for a private project./,
    );
    const event = join(lib.dir, '.git', `${PLANTED}-event.json`);
    writeFileSync(
      event,
      JSON.stringify({
        pull_request: {
          title: 'Fine',
          body: `About ${PLANTED}`,
          head: { ref: 'b', sha: lib.git('rev-parse', 'HEAD') },
          base: { sha: lib.git('rev-parse', 'base') },
        },
      }),
    );
    expect(checked(lib.dir, [], { GITHUB_EVENT_PATH: event }).gates[0]!.says).toContain(
      'pull request body:1:7 uses a name reserved',
    );
  });

  it('asks Changesets for a changeset, and a major one for its upgrade guide', () => {
    const lib = project('docs:\n  upgrade: docs/upgrade/v{major}.md\n', { '.changeset/config.json': '{}' });
    const none = faking({
      'npx --no-install changeset status': {
        status: 1,
        stderr: 'Some packages have been changed but no changesets were found.',
      },
    });
    expect(checked(lib.dir, [], {}, none).gates).toEqual([
      {
        gate: 'changeset',
        ok: false,
        says: expect.stringContaining('No changeset since base'),
        command: 'npx --no-install changeset status --since=base',
        exit: 1,
      },
    ]);
    const some = faking({ 'npx --no-install changeset status': { status: 0 } });
    lib.commit('A major change', { '.changeset/big.md': "---\n'@acme/lib': major\n---\n\nIt breaks.\n" });
    expect(checked(lib.dir, [], {}, some).gates[0]).toMatchObject({
      ok: false,
      says: expect.stringContaining('.changeset/big.md is a major change, and docs/upgrade/v2.md'),
    });
    lib.commit('Its guide', { 'docs/upgrade/v2.md': '# 2.0\n' });
    expect(checked(lib.dir, [], {}, some).gates[0]).toMatchObject({
      ok: true,
      says: 'A major changeset, with its upgrade guide docs/upgrade/v2.md.',
    });
    expect(checked(lib.dir, [], { GITHUB_HEAD_REF: 'changeset-release/main' }, none).gates[0]).toMatchObject({
      ok: true,
    });
    lib.git('switch', '-q', '-c', 'changeset-release/main');
    expect(checked(lib.dir, [], { GITHUB_HEAD_REF: '' }, none).gates[0]).toMatchObject({
      ok: true,
      says: 'A Version Packages branch needs no changeset.',
    });
  });

  it('refuses a forbidden path, or a file that holds a forbidden pattern', () => {
    const config =
      "forbid:\n  - { path: ashlar.baseline.json, why: 'Fix the breaks.' }\n  - { path: ashlar.config.ts, matches: baseline, why: 'No baseline, ever.' }\n";
    const lib = project(config, { 'ashlar.config.ts': 'export default {};\n' });
    expect(checked(lib.dir, []).gates[0]).toMatchObject({ gate: 'forbid', ok: true });
    lib.write('ashlar.config.ts', "export default { baseline: 'x' };\n");
    lib.write('ashlar.baseline.json', '{}');
    expect(checked(lib.dir, []).gates[0]).toMatchObject({
      ok: false,
      says: 'ashlar.baseline.json exists. Fix the breaks. ashlar.config.ts holds /baseline/. No baseline, ever.',
    });
  });

  it('runs a command gate with its placeholders, and reads only its exit and its ok', () => {
    const config = [
      'gates:',
      `  good: { at: [pr], run: "node -e 'console.log(JSON.stringify({ ok: true, base: process.argv[1] }))' {base}" }`,
      `  says-no: { at: [pr], run: "node -e 'console.log(JSON.stringify({ ok: false }))'" }`,
      '  not-json: { at: [pr], run: echo fine }',
      `  exits: { at: [pr], run: "echo '{}'; exit 3" }`,
      "  later: { at: [release], run: 'exit 9' }",
    ].join('\n');
    const lib = project(`${config}\n`);
    const result = checked(lib.dir, []);
    expect(result.code).toBe(1);
    expect(result.gates.map((gate) => [gate.gate, gate.ok])).toEqual([
      ['good', true],
      ['says-no', false],
      ['not-json', false],
      ['exits', false],
    ]);
    expect(result.gates[0]!.json).toEqual({ ok: true, base: 'base' });
    expect(result.gates[2]!.says).toBe('It exited with 0 and printed no JSON.');
    expect(checked(lib.dir, ['--only', 'good'])).toMatchObject({ code: 0, ok: true });
    expect(cli(lib.dir, ['check', '--only', 'nope', '--record', 'file:record.json'])).toMatchObject({
      code: 2,
    });
  });
});
