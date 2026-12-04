import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { yamlOf } from '../src/commands/init.ts';
import { validatorFor } from '../src/config/schema.ts';
import { cli, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
const folders: string[] = [];
afterEach(() => {
  repos.splice(0).forEach((each) => each.remove());
  folders.splice(0).forEach((each) => rmSync(each, { recursive: true, force: true }));
});

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

const pkg = (fields: Record<string, unknown>): string => `${JSON.stringify(fields, null, 2)}\n`;

const CI = `name: CI
on:
  push:
    branches: [main, 'release/*']
  pull_request:
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: node scripts/private-names.ts
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec changeset status --since=origin/\${{ github.base_ref }}
      - run: node scripts/upgrade-guide.ts origin/\${{ github.base_ref }}
      - run: pnpm lint
      - name: The JSON contracts
        run: pnpm exec rehearse compare --base origin/\${{ github.base_ref || 'main' }} --announce-from changesets 'contracts/**'
`;

const RELEASE = `name: Release
on:
  push:
    branches: [main, 'release/*']
jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: pnpm install --frozen-lockfile
      - uses: changesets/action@v1
        with:
          version-script: pnpm release:version
          publish-script: pnpm release:publish
`;

const DOCS = `name: Docs
on: workflow_dispatch
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: pnpm install --frozen-lockfile
      - run: pnpm docs:build
      - uses: actions/upload-pages-artifact@v4
        with:
          path: ./docs/dist/
  deploy:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/deploy-pages@v4
`;

const LIBRARY = {
  'package.json': pkg({
    name: '@acme/lib',
    version: '1.4.0',
    homepage: 'https://lib.acme.dev/',
    scripts: {
      lint: 'node scripts/private-names.ts && node scripts/no-baseline.ts && ashlar check',
      'release:version':
        'changeset version && node scripts/changelog.ts && prettier --write CHANGELOG.md package.json docs/since.json',
      'release:publish': 'node scripts/release.ts',
    },
    devDependencies: {
      '@kurvball/ashlar':
        'https://github.com/kurvball/ashlar/releases/download/v1.9.0/kurvball-ashlar-1.9.0.tgz',
      '@acme/ui': 'https://github.com/acme/ui/releases/download/v2.0.0/acme-ui-2.0.0.tgz',
      prettier: '3.6.2',
    },
  }),
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  '.changeset/config.json': '{}\n',
  '.github/workflows/ci.yml': CI,
  '.github/workflows/release.yml': RELEASE,
  '.github/workflows/docs.yml': DOCS,
  'scripts/private-names.ts': `import { createHash } from 'node:crypto';\nconst RESERVED = new Set(['${HASH_A}', '${HASH_B}', '${HASH_A}']);\nexport const reserved = (word: string) => RESERVED.has(createHash('sha256').update(word).digest('hex'));\n`,
  'scripts/upgrade-guide.ts': "export const UPGRADE = 'docs/src/content/docs/upgrade/';\n",
  'scripts/no-baseline.ts': "export const FILE = 'ashlar.baseline.json';\n",
  'docs/since.json': '{ "init": "unreleased" }\n',
  'docs/src/content/docs/index.mdx': '# Lib\n',
  'docs/src/content/docs/reference/cli.mdx': '<Since v="1.2.0" /> The cli.\n',
  'docs/src/components/README.md': 'Write <Since v="unreleased" /> on a new page.\n',
  'test/fixtures/old/page.md': '<Since v="0.1.0" />\n',
};

interface Init {
  readonly code: number;
  readonly json: {
    ok: boolean;
    outcome: string;
    facts: { config: string; found: { what: string; from: string; becomes: string | null; note?: string }[] };
    refusals: { gate: string; says: string }[];
  };
  readonly config: Record<string, unknown>;
}

function init(dir: string, ...args: string[]): Init {
  const said = cli(dir, ['init', '--json', ...args]);
  const json = JSON.parse(said.out) as Init['json'];
  return { code: said.code, json, config: parse(json.facts.config) as Record<string, unknown> };
}

describe('marquee init', () => {
  it('turns a library that copies the release scripts into the marquee.yaml written by hand', () => {
    const lib = repo(LIBRARY);
    repos.push(lib);
    const { code, json, config } = init(lib.dir);
    expect(code).toBe(0);
    expect(json.outcome).toBe('planned');
    expect(validatorFor('plan')(json)).toBe(true);
    expect(config).toEqual({
      lines: { release: 'release/{major}.x' },
      units: {
        package: { kind: 'npm' },
        docs: { kind: 'pages', build: 'pnpm docs:build', out: 'docs/dist', domain: 'lib.acme.dev' },
      },
      gates: {
        ashlar: { at: ['pr'], run: 'pnpm exec ashlar check --gate --since {base}' },
        rehearse: {
          at: ['pr'],
          run: "pnpm exec rehearse compare --base {base} --announce-from changesets 'contracts/**' --json",
        },
      },
      names: { reserved: [HASH_A, HASH_B] },
      forbid: [
        {
          path: 'ashlar.baseline.json',
          why: 'This repository passes every Ashlar rule with no baseline. Fix the breaks, and remove the file.',
        },
        {
          path: 'ashlar.config.ts',
          matches: 'baseline',
          why: 'This repository passes every Ashlar rule with no baseline, so its Ashlar config names none.',
        },
      ],
      family: [
        { package: '@kurvball/ashlar', repository: 'kurvball/ashlar' },
        { package: '@acme/ui', repository: 'acme/ui' },
      ],
      changelog: { format: 'prettier --write CHANGELOG.md package.json docs/since.json' },
      docs: {
        upgrade: 'docs/src/content/docs/upgrade/v{major}.mdx',
        since: ['docs/since.json', 'docs/src/content/docs'],
      },
    });
    expect(json.facts.config).toContain('  package: { kind: npm }\n');
    expect(json.facts.config).toContain(
      '  ashlar: { at: [pr], run: "pnpm exec ashlar check --gate --since {base}" }\n',
    );
    expect(json.facts.config).toContain('  since: [docs/since.json, docs/src/content/docs]\n');
    const becomes = json.facts.found.map((each) => each.becomes);
    expect(becomes).toContain('the changeset gate, built in');
    expect(json.facts.found.find((each) => each.what.includes('changelog.ts'))).toMatchObject({
      from: '.github/workflows/release.yml, its version-script',
      becomes: null,
    });
    expect(existsSync(join(lib.dir, 'marquee.yaml'))).toBe(false);
  });

  it('writes the file with --yes, reads it back as a valid config, and refuses to write over it', () => {
    const lib = repo(LIBRARY);
    repos.push(lib);
    const wrote = cli(lib.dir, ['init', '--yes']);
    expect(wrote.code).toBe(0);
    expect(wrote.out).toContain('Wrote marquee.yaml.');
    const text = readFileSync(join(lib.dir, 'marquee.yaml'), 'utf8');
    expect(text.split('\n')[0]).toBe(
      '# yaml-language-server: $schema=https://marquee.kurvball.ca/schema/v1/config.schema.json',
    );
    expect(cli(lib.dir, ['names']).code).toBe(0);
    const again = cli(lib.dir, ['init', '--yes']);
    expect(again.code).toBe(1);
    expect(again.out).toContain('init: marquee.yaml is already here.');
    expect(readFileSync(join(lib.dir, 'marquee.yaml'), 'utf8')).toBe(text);
  });

  it("writes another name at the root with --config, and refuses a folder where init's paths would mean another place", () => {
    const lib = repo(LIBRARY);
    repos.push(lib);
    const inside = cli(join(lib.dir, 'docs'), ['init', '--config', 'draft.yaml', '--yes']);
    expect(inside.code).toBe(1);
    expect(inside.out).toContain("draft.yaml isn't at the repository's root");
    expect(existsSync(join(lib.dir, 'docs', 'draft.yaml'))).toBe(false);
    const said = cli(join(lib.dir, 'docs'), ['init', '--config', '../marquee.draft.yaml', '--yes']);
    expect(said.code).toBe(0);
    expect(existsSync(join(lib.dir, 'marquee.draft.yaml'))).toBe(true);
    expect(existsSync(join(lib.dir, 'marquee.yaml'))).toBe(false);
  });

  it('writes nothing when it finds nothing', () => {
    const bare = repo({ 'README.md': '# A note\n' });
    repos.push(bare);
    const { json } = init(bare.dir, '--yes');
    expect(json.outcome).toBe('nothing');
    expect(existsSync(join(bare.dir, 'marquee.yaml'))).toBe(false);
  });

  it('keeps strings as they are when it tightens the flow lists', () => {
    const text = yamlOf({
      gates: { odd: { at: ['pr'], run: 'x --note "at: [ pr ]"' } },
      changelog: { format: 'fmt since: [ x ]' },
      docs: { since: ['a ]b', 'docs'] },
    });
    expect(parse(text)).toEqual({
      gates: { odd: { at: ['pr'], run: 'x --note "at: [ pr ]"' } },
      changelog: { format: 'fmt since: [ x ]' },
      docs: { since: ['a ]b', 'docs'] },
    });
    expect(text).toContain('odd: { at: [pr], run:');
  });

  it('reads a workflow as it runs: its working directory, expressions, steps after the build, and other inputs', () => {
    const site = repo({
      'package.json': pkg({
        name: 'site',
        version: '1.0.0',
        private: true,
        homepage: 'https://www.npmjs.com/package/site',
        workspaces: ['packages/*'],
        scripts: { 'version-packages': 'changeset version && prettier --write CHANGELOG.md' },
      }),
      'site/CNAME': 'Docs.Example.COM\r\nother.example.com\r\n',
      'package-lock.json': '{ "x-added-in": "1.0.0" }\n',
      'docs/café/b.md': '<Since v="1.0.0" /> A page.\n',
      'scripts/fetch.mjs': `const filename = 'tool.tgz';\nconst sum = '${HASH_A}';\n`,
      '.github/workflows/pages.yml': `on:
  push:
    branches: [main, 'feature/*', 'release/**']
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - run: npm ci
      - run: npm run build
        working-directory: site
      - run: touch site/out/.nojekyll
      - uses: actions/upload-pages-artifact@v4
        with:
          path: site/out
      - uses: actions/deploy-pages@v4
  publish:
    runs-on: ubuntu-latest
    steps:
      - run: node scripts/fetch.mjs
      - uses: changesets/action@v1
        with:
          version: npm run version-packages
          publish: npx changeset publish
      - run: |
          npx rehearse compare \\
            --base origin/main --out report
      - run: npx rehearse compare --base origin/main > report.json
`,
    });
    repos.push(site);
    const { json, config } = init(site.dir);
    expect(config.lines).toEqual({ release: 'release/{major}.x' });
    expect(config.units).toEqual({
      docs: { kind: 'pages', build: 'cd site && npm run build', out: 'site/out', domain: 'docs.example.com' },
    });
    expect(config.gates).toEqual({
      rehearse: { at: ['pr'], run: 'npx --no-install rehearse compare --base {base} --out report --json' },
    });
    expect(config.names).toBeUndefined();
    expect(config.changelog).toEqual({ format: 'prettier --write CHANGELOG.md' });
    expect(config.docs).toEqual({ since: ['docs/café'] });
    const left = json.facts.found.filter((each) => each.becomes === null).map((each) => each.what);
    expect(left).toContain('Pushes to `feature/*`');
    expect(left).toContain('A private root, site, over a workspace of packages');
  });

  it('leaves a Pages build that reads a GitHub expression, takes no domain from a code host, and maps ./ to the root', () => {
    const pages = (run: string): string => `on: workflow_dispatch
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - run: ${run}
      - uses: actions/upload-pages-artifact@v4
        with:
          path: ./
      - uses: actions/deploy-pages@v4
`;
    const jekyll = repo({
      '.github/workflows/pages.yml': pages(
        'bundle exec jekyll build --baseurl "${{ steps.pages.outputs.base_path }}"',
      ),
    });
    const plain = repo({
      'package.json': pkg({
        name: 'p',
        version: '1.0.0',
        private: true,
        homepage: 'https://github.com/acme/p',
      }),
      '.github/workflows/pages.yml': pages('make site'),
    });
    repos.push(jekyll, plain);
    const left = init(jekyll.dir);
    expect(left.config).toEqual({});
    expect(left.json.facts.found[0]).toMatchObject({
      becomes: null,
      note: expect.stringContaining('GitHub expression'),
    });
    expect(init(plain.dir).config.units).toEqual({ docs: { kind: 'pages', build: 'make site', out: '.' } });
  });

  it("runs the tool from its own entry point in the tool's repository, and with --json before the gate answer", () => {
    const own = repo({
      'package.json': pkg({
        name: '@kurvball/ashlar',
        version: '1.8.1',
        bin: { ashlar: './dist/cli.js' },
        scripts: { lint: 'prettier --check . && node src/cli.ts check && node src/cli.ts onboard --check' },
      }),
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    });
    const older = repo({
      'package.json': pkg({
        name: '@acme/app',
        version: '0.1.0',
        private: true,
        scripts: { check: 'ashlar check' },
        devDependencies: { '@kurvball/ashlar': '^1.7.2' },
      }),
    });
    repos.push(own, older);
    expect(init(own.dir).config.gates).toEqual({
      ashlar: { at: ['pr'], run: 'node src/cli.ts check --gate --since {base}' },
    });
    const { json, config } = init(older.dir);
    expect(config.gates).toEqual({ ashlar: { at: ['pr'], run: 'npx --no-install ashlar check --json' } });
    expect(config.units).toBeUndefined();
    expect(json.facts.found.find((each) => each.becomes === 'gates.ashlar')?.note).toBe(
      'ashlar 1.8.0 and later print the gate answer with --gate.',
    );
  });

  it('names what it leaves for you: desktop builds, images, Cloud Run, and a gate that reads other expressions', () => {
    const app = repo({
      'package.json': pkg({ name: '@acme/app', version: '3.0.0', private: true }),
      'packages/ui/package.json': pkg({ name: '@acme/ui', version: '3.0.0' }),
      'packages/site/package.json': pkg({ name: '@acme/site', version: '3.0.0', private: true }),
      '.github/workflows/desktop.yml': `on: workflow_dispatch
jobs:
  build:
    runs-on: macos-latest
    steps:
      - run: npx electron-builder --mac --publish never
`,
      '.github/workflows/servers.yml': `on:
  push:
    branches: [trunk]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: docker/build-push-action@v6
      - run: gcloud run deploy api --image "$IMAGE"
      - run: pnpm exec rehearse compare --base \${{ github.event.before }} --world \${{ vars.WORLD }}
`,
    });
    repos.push(app);
    const { json, config } = init(app.dir);
    expect(config).toEqual({});
    const left = json.facts.found
      .filter((each) => each.becomes === null)
      .map((each) => [each.what, each.from]);
    expect(left).toEqual([
      ['The npm package @acme/ui in packages/ui', 'packages/ui/package.json'],
      ['`rehearse compare`', '.github/workflows/servers.yml'],
      ['electron-builder', '.github/workflows/desktop.yml'],
      ['A container image', '.github/workflows/servers.yml'],
      ['A Cloud Run deploy', '.github/workflows/servers.yml'],
    ]);
    const text = cli(app.dir, ['init']).out;
    expect(text).toContain('It found nothing it releases.');
    expect(text).toContain('It leaves these for you:');
    expect(text).toContain('see "Ship a desktop app"');
  });

  it('takes a Rehearse gate only with a plain base, and with --gate from Rehearse 1.7.0', () => {
    const gateOf = (run: string, rehearse?: string): unknown => {
      const made = repo({
        'package.json': pkg({
          name: '@acme/lib',
          version: '1.0.0',
          ...(rehearse === undefined ? {} : { devDependencies: { '@kurvball/rehearse': rehearse } }),
        }),
        '.github/workflows/ci.yml': `on: pull_request\njobs:\n  c:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${JSON.stringify(run)}\n`,
      });
      repos.push(made);
      return (
        (init(made.dir).config.gates as Record<string, { run: string }> | undefined)?.rehearse?.run ?? null
      );
    };
    expect(
      gateOf('npx rehearse compare --base "$(git merge-base origin/main HEAD)" --out report'),
    ).toBeNull();
    expect(gateOf('npx rehearse compare --base main; echo done')).toBeNull();
    expect(gateOf("npx rehearse compare --base origin/main --json 'contracts/**'", '^1.7.0')).toBe(
      "npx --no-install rehearse compare --base {base} 'contracts/**' --gate",
    );
    expect(gateOf('npx rehearse compare', '1.6.0')).toBe(
      'npx --no-install rehearse compare --base {base} --json',
    );
  });

  it("takes Rehearse's PR Action as the rehearse gate, and says to leave the comment to the report", () => {
    const action = (inputs: string, more = ''): string => `on: pull_request
jobs:
  stage:
    runs-on: ubuntu-latest
    steps:
      - uses: kurvball/rehearse@v1.9.0
${inputs}${more}`;
    const rehearse = pkg({
      name: '@acme/lib',
      version: '1.0.0',
      devDependencies: { '@kurvball/rehearse': '1.9.0' },
    });
    const posts = repo({ 'package.json': rehearse, '.github/workflows/rehearse.yml': action('') });
    const bare = repo({ '.github/workflows/rehearse.yml': action('') });
    const quiet = repo({
      'package.json': rehearse,
      '.github/workflows/rehearse.yml': action(
        "        with:\n          comment: false\n          affected: false\n          scenarios: 'contracts/**'\n",
      ),
    });
    const both = repo({
      '.github/workflows/rehearse.yml': action('', '      - run: npx rehearse compare --base origin/main\n'),
    });
    repos.push(posts, quiet, both, bare);
    const actionOf = (found: Init['json']['facts']['found']) =>
      found.find((each) => each.what === "Rehearse's PR Action");
    expect(actionOf(init(bare.dir).json.facts.found)).toMatchObject({
      becomes: null,
      note: expect.stringContaining('add @kurvball/rehearse 1.7.0 or later'),
    });
    const said = init(posts.dir);
    expect(said.config.gates).toEqual({
      rehearse: {
        at: ['pr'],
        run: 'npx --no-install rehearse compare --base {base} --affected --announce-from changesets --gate',
      },
    });
    expect(actionOf(said.json.facts.found)).toMatchObject({
      what: "Rehearse's PR Action",
      becomes: 'gates.rehearse',
      note: expect.stringContaining('comment: false'),
    });
    const silent = init(quiet.dir);
    expect(silent.config.gates).toEqual({
      rehearse: {
        at: ['pr'],
        run: "npx --no-install rehearse compare --base {base} --announce-from changesets 'contracts/**' --gate",
      },
    });
    expect(actionOf(silent.json.facts.found)).not.toHaveProperty('note');
    const twice = init(both.dir);
    expect(twice.json.facts.found.find((each) => each.what === "Rehearse's PR Action")).toMatchObject({
      becomes: null,
    });
    expect((twice.config.gates as Record<string, unknown>).rehearse).toBeDefined();
  });

  it("reads a job's default working directory, leaves one that reads an expression, and keeps a lone package whose workspace file holds settings", () => {
    const pages = (dirs: string): string => `on: workflow_dispatch
jobs:
  build:
    runs-on: ubuntu-latest
${dirs}    steps:
      - run: npm run build
      - uses: actions/upload-pages-artifact@v4
        with:
          path: site/dist
      - uses: actions/deploy-pages@v4
`;
    const defaults = repo({
      '.github/workflows/pages.yml': pages('    defaults:\n      run:\n        working-directory: site\n'),
    });
    const expression = repo({
      '.github/workflows/pages.yml': pages(
        '    defaults:\n      run:\n        working-directory: ${{ matrix.dir }}\n',
      ),
    });
    const lone = repo({
      'package.json': pkg({ name: 'c', version: '1.0.0', private: true }),
      'pnpm-workspace.yaml': 'allowBuilds:\n  esbuild: false\n',
      '.github/workflows/release.yml':
        'on: push\njobs:\n  r:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm publish\n',
    });
    repos.push(defaults, expression, lone);
    expect(init(defaults.dir).config.units).toEqual({
      docs: { kind: 'pages', build: 'cd site && npm run build', out: 'site/dist' },
    });
    expect(init(expression.dir).config.units).toBeUndefined();
    expect(init(lone.dir).config.units).toEqual({ package: { kind: 'npm' } });
  });

  it('takes no issue-numbered branches as lines, and says when it cannot tell the main branch', () => {
    const origin = mkdtempSync(join(tmpdir(), 'marquee-origin-'));
    folders.push(origin);
    const lib = repo({
      '.github/workflows/ci.yml': "on:\n  push:\n    branches: [trunk, 'fix/*']\njobs: {}\n",
    });
    repos.push(lib);
    execFileSync('git', ['init', '-q', '--bare', origin]);
    lib.git('branch', '-m', 'trunk');
    lib.git('remote', 'add', 'origin', origin);
    lib.git('push', '-q', 'origin', 'trunk:fix/1234');
    lib.git('fetch', '-q', 'origin');
    lib.git('switch', '-q', '--detach');
    const { json, config } = init(lib.dir);
    expect(config.lines).toBeUndefined();
    expect(json.facts.found[0]).toMatchObject({ what: 'The main branch', becomes: null });
    expect(json.facts.found.map((each) => each.what)).toContain('Pushes to `fix/*`');
  });

  it('takes main or master as main when origin names no default branch, and the branch it is on only last', () => {
    const lib = repo({ 'package.json': pkg({ name: '@acme/lib', version: '1.0.0' }) });
    repos.push(lib);
    lib.git('switch', '-q', '-c', 'setup-marquee');
    expect(init(lib.dir).config.lines).toBeUndefined();
    lib.git('branch', '-q', '-m', 'main', 'trunk');
    const { json, config } = init(lib.dir);
    expect(config.lines).toEqual({ main: 'setup-marquee' });
    expect(json.facts.found[0]).toMatchObject({ what: 'The branch setup-marquee, as main', from: 'git' });
  });

  it("names lines after the branches that exist, keeps a main that isn't main, and a guide's own naming", () => {
    const origin = mkdtempSync(join(tmpdir(), 'marquee-origin-'));
    folders.push(origin);
    const lib = repo({
      'package.json': pkg({ name: '@acme/lib', version: '2.4.0' }),
      '.github/workflows/ci.yml': "on:\n  push:\n    branches: [trunk, 'maintenance/*']\njobs: {}\n",
      'docs/src/content/docs/upgrade/1.0.md': '# 1.0\n',
      'docs/src/content/docs/upgrade/2.0.md': '# 2.0\n',
    });
    repos.push(lib);
    execFileSync('git', ['init', '-q', '--bare', origin]);
    lib.git('branch', '-m', 'trunk');
    lib.git('remote', 'add', 'origin', origin);
    lib.git('push', '-q', 'origin', 'trunk', 'trunk:maintenance/2.3');
    lib.git('fetch', '-q', 'origin');
    lib.git('remote', 'set-head', 'origin', 'trunk');
    const { config } = init(lib.dir);
    expect(config.lines).toEqual({ main: 'trunk', release: 'maintenance/{major}.{minor}' });
    expect(config.docs).toEqual({ upgrade: 'docs/src/content/docs/upgrade/{major}.0.md' });
  });

  it('needs a git repository', () => {
    const folder = mkdtempSync(join(tmpdir(), 'marquee-plain-'));
    folders.push(folder);
    const said = cli(folder, ['init']);
    expect(said.code).toBe(2);
    expect(said.err).toContain("isn't in a git repository");
  });
});
