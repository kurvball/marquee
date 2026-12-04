import { afterEach, describe, expect, it } from 'vitest';
import { repo, type Repo } from './helpers.ts';
import { type Init, init, pkg } from './init-helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

describe('marquee init, its gates', () => {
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

  it("writes Cast's gate by the version installed: the changeset check from 1.5.0, the gate answer from 1.3.0", () => {
    const castAt = (spec: string): Init => {
      const made = repo({
        'package.json': pkg({
          name: '@acme/agents',
          version: '1.0.0',
          scripts: { lint: 'rolecast check' },
          devDependencies: { '@kurvball/cast': spec },
        }),
      });
      repos.push(made);
      return init(made.dir);
    };
    const tarball = castAt(
      'https://github.com/kurvball/cast/releases/download/v1.5.0/kurvball-cast-1.5.0.tgz',
    );
    expect(tarball.config.gates).toEqual({
      cast: {
        at: ['pr'],
        run: 'npx --no-install rolecast check --gate --since {base} --announce-from changesets',
      },
    });
    expect(tarball.json.facts.found.find((each) => each.becomes === 'gates.cast')).not.toHaveProperty('note');
    const middle = castAt('1.4.2');
    expect(middle.config.gates).toEqual({
      cast: { at: ['pr'], run: 'npx --no-install rolecast check --gate --since {base}' },
    });
    expect(middle.json.facts.found.find((each) => each.becomes === 'gates.cast')?.note).toBe(
      'rolecast 1.5.0 and later also refuse a role change no changeset announces, with --announce-from changesets.',
    );
    const old = castAt('^1.2.0');
    expect(old.config.gates).toEqual({ cast: { at: ['pr'], run: 'npx --no-install rolecast check --json' } });
    expect(old.json.facts.found.find((each) => each.becomes === 'gates.cast')?.note).toBe(
      'rolecast 1.3.0 and later print the gate answer with --gate.',
    );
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
});
