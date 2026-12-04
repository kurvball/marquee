import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { type Runner, spawnRunner } from '../src/shell.ts';
import { cli, EMPTY, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const CHANGESET = fileURLToPath(new URL('../node_modules/@changesets/cli/bin.js', import.meta.url));

const changesets: Runner = (program, args, options) =>
  program === 'npx' && args[1] === 'changeset'
    ? spawnRunner(process.execPath, [CHANGESET, ...args.slice(2)], options)
    : spawnRunner(program, args, options);

const CONFIG = JSON.stringify({
  baseBranch: 'main',
  access: 'restricted',
  commit: false,
  changelog: '@changesets/cli/changelog',
  privatePackages: { version: true, tag: true },
});

function library(version: string, config = 'docs:\n  since: [docs]\n'): Repo {
  const lib = repo({
    'package.json': `${JSON.stringify({ name: '@acme/lib', version, private: true }, null, 2)}\n`,
    'marquee.yaml': config,
    'record.json': EMPTY,
    '.changeset/config.json': CONFIG,
    'CHANGELOG.md': '# Changelog\n\nEvery version, newest first.\n',
    'docs/guide.mdx': '<Since v="unreleased" />\n',
  });
  repos.push(lib);
  return lib;
}

function versioned(dir: string, yes: boolean) {
  const said = cli(
    dir,
    ['version', '--json', '--record', 'file:record.json', ...(yes ? ['--yes'] : [])],
    { GITHUB_REF_NAME: 'main' },
    changesets,
  );
  const value = JSON.parse(said.out) as {
    outcome: string;
    facts: Record<string, string>;
    steps: { does: string; done: boolean }[];
  };
  expect(validatorFor('plan')(value), JSON.stringify(validatorFor('plan').errors)).toBe(true);
  return { code: said.code, ...value };
}

describe('marquee version', () => {
  it('says there is nothing to do when no changeset waits', () => {
    const lib = library('1.0.0');
    expect(versioned(lib.dir, false)).toMatchObject({ outcome: 'nothing', facts: { version: '1.0.0' } });
  });

  it('runs Changesets, places and dates the section, and stamps what was unreleased', () => {
    const lib = library('1.0.0');
    lib.commit('A fix', { '.changeset/fix.md': "---\n'@acme/lib': patch\n---\n\nA fix users notice.\n" });
    const planned = versioned(lib.dir, false);
    expect(planned.facts).toMatchObject({ version: '1.0.0', next: '1.0.1' });
    expect(planned.steps.map((step) => step.does)).toEqual([
      "Run Changesets' version step: the version in package.json, and a changelog section from the changesets",
      "Place the new section under the changelog's introduction, and date it 2026-12-03",
      'Replace "unreleased" with 1.0.1 in 1 file',
    ]);
    expect(versioned(lib.dir, true)).toMatchObject({ code: 0, outcome: 'done' });
    expect(JSON.parse(readFileSync(join(lib.dir, 'package.json'), 'utf8')).version).toBe('1.0.1');
    expect(readFileSync(join(lib.dir, 'CHANGELOG.md'), 'utf8')).toBe(
      '# Changelog\n\nEvery version, newest first.\n\n## 1.0.1\n\n_Released 2026-12-03._\n\n### Patch Changes\n\n- A fix users notice.\n',
    );
    expect(readFileSync(join(lib.dir, 'docs/guide.mdx'), 'utf8')).toBe('<Since v="1.0.1" />\n');
  });

  it('raises a waiting patch to minor on main when an open line could take the next version', () => {
    const lib = library('1.1.0', 'lines:\n  release: release/{major}.x\n');
    lib.git('tag', '-a', 'v1.1.0', '-m', 'x');
    lib.git('switch', '-q', '-c', 'release/1.x');
    lib.commit('Fix on the line', {
      'package.json': `${JSON.stringify({ name: '@acme/lib', version: '1.1.1', private: true }, null, 2)}\n`,
    });
    lib.git('tag', '-a', 'v1.1.1', '-m', 'x');
    lib.git('switch', '-q', 'main');
    lib.commit('The same fix on main', { '.changeset/fix.md': "---\n'@acme/lib': patch\n---\n\nA fix.\n" });
    const planned = versioned(lib.dir, false);
    expect(planned.facts).toMatchObject({ version: '1.1.0', next: '1.2.0', raised: '.changeset/fix.md' });
    expect(planned.steps[0]!.does).toBe(
      'Raise .changeset/fix.md to minor, so main moves to 1.2.0 and stays above release/1.x',
    );
    versioned(lib.dir, true);
    expect(JSON.parse(readFileSync(join(lib.dir, 'package.json'), 'utf8')).version).toBe('1.2.0');
  });
});

describe('stamping "unreleased"', () => {
  it('fills in each convention the family uses, and every "unreleased" in a JSON file named directly', async () => {
    const { stampAll, unreleasedIn } = await import('../src/pieces/stamp.ts');
    const lib = library('1.0.0');
    lib.write('src/usage.ts', "const a = { since: 'unreleased' };\n");
    lib.write('schema/v1/x.schema.json', '{ "x-added-in": "unreleased" }\n');
    lib.write('docs/page.mdx', '<Since v=\'unreleased\' /> and <Since v="unreleased" />\n');
    lib.write('docs/reference/cli.md', '---\nadded: unreleased\n---\n');
    lib.write('docs/since.json', '{ "cli": { "check": "unreleased", "move": "0.1.0" } }\n');
    const found = unreleasedIn(lib.dir, ['src/usage.ts', 'schema/v1', 'docs', 'docs/since.json']);
    expect(found.map((each) => [each.file.slice(lib.dir.length + 1), each.whole])).toEqual([
      ['src/usage.ts', false],
      ['schema/v1/x.schema.json', false],
      ['docs/guide.mdx', false],
      ['docs/page.mdx', false],
      ['docs/reference/cli.md', false],
      ['docs/since.json', true],
    ]);
    stampAll(found, '1.2.0');
    expect(readFileSync(join(lib.dir, 'src/usage.ts'), 'utf8')).toBe("const a = { since: '1.2.0' };\n");
    expect(readFileSync(join(lib.dir, 'schema/v1/x.schema.json'), 'utf8')).toBe(
      '{ "x-added-in": "1.2.0" }\n',
    );
    expect(readFileSync(join(lib.dir, 'docs/page.mdx'), 'utf8')).toBe(
      '<Since v=\'1.2.0\' /> and <Since v="1.2.0" />\n',
    );
    expect(readFileSync(join(lib.dir, 'docs/reference/cli.md'), 'utf8')).toBe('---\nadded: 1.2.0\n---\n');
    expect(readFileSync(join(lib.dir, 'docs/since.json'), 'utf8')).toBe(
      '{ "cli": { "check": "1.2.0", "move": "0.1.0" } }\n',
    );
  });
});
