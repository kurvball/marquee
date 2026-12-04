import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { VERSION } from '../src/version.ts';
import { cli, packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

function valid(schema: string, text: string): unknown {
  const value = JSON.parse(text) as unknown;
  const validate = validatorFor(schema);
  expect(validate(value), JSON.stringify(validate.errors)).toBe(true);
  return value;
}

function library(
  config = 'units:\n  package: { kind: npm }\n  docs: { kind: pages, build: pnpm docs:build, out: docs/dist, domain: lib.example.com }\n',
): Repo {
  const lib = repo({ 'package.json': packageJson('1.2.0'), 'marquee.yaml': config });
  repos.push(lib);
  return lib;
}

describe('marquee', () => {
  it('prints its version and its help', () => {
    expect(cli('.', ['--version'])).toEqual({ code: 0, out: `${VERSION}\n`, err: '' });
    expect(cli('.', ['help']).out).toMatch(/^Marquee releases a project/);
  });

  it('exits with 2 on an unknown command or option, and says so as JSON when asked', () => {
    expect(cli('.', ['nope'])).toMatchObject({
      code: 2,
      err: "marquee doesn't know the command `nope`. Run marquee help for the list.\n",
    });
    const said = cli('.', ['status', '--nope', '--json']);
    expect(said.code).toBe(2);
    expect(valid('error', said.out)).toEqual({
      v: 1,
      ok: false,
      error: { code: 'usage', says: "marquee doesn't know the option --nope." },
    });
  });

  it('says how to fix a config it refuses, with exit 2', () => {
    const lib = library('units:\n  package: { kind: nmp }\n');
    const said = cli(lib.dir, ['status', '--record', 'file:record.json']);
    expect(said.code).toBe(2);
    expect(said.err).toContain("`units.package` has kind `nmp`, which Marquee doesn't know.");
  });

  it('asks for a repository when the record is GitHub and none can be told', () => {
    const lib = library();
    const said = cli(lib.dir, ['status']);
    expect(said.code).toBe(2);
    expect(said.err).toContain("Marquee can't tell which GitHub repository this is");
  });
});

describe('marquee status', () => {
  it('says what runs in each ring and where production came from', () => {
    const lib = library();
    lib.git('tag', '-a', 'v1.2.0', '-m', 'v1.2.0');
    writeFileSync(
      join(lib.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        releases: [],
        deployments: [
          {
            id: '4',
            environment: 'production',
            ref: 'v1.2.0',
            task: 'marquee:promote',
            payload: {},
            createdAt: '2026-12-02T10:00:00Z',
            creator: 'owner',
            state: 'success',
          },
        ],
      }),
    );
    const said = cli(lib.dir, ['status', '--record', 'file:record.json']);
    expect(said.code).toBe(0);
    expect(said.out).toBe(
      [
        `Marquee reads the file record ${join(lib.dir, 'record.json')}.`,
        'The version file says 1.2.0.',
        '',
        'Ring        Runs    Since       By     Deployment',
        'production  v1.2.0  2026-12-02  owner  4',
        '',
        'Production runs v1.2.0, from Deployment 4.',
        '',
        'No release line is open.',
        '',
      ].join('\n'),
    );
    const json = valid('status', cli(lib.dir, ['status', '--json', '--record', 'file:record.json']).out);
    expect(json).toMatchObject({ production: { tag: 'v1.2.0', source: 'deployment', deployment: '4' } });
  });
});

describe('marquee plan', () => {
  it('plans a library release into production, and changes nothing', () => {
    const lib = library();
    lib.git('tag', '-a', 'v1.2.0', '-m', 'v1.2.0');
    const said = cli(lib.dir, ['plan', 'production', '--record', 'file:record.json'], {
      GITHUB_REPOSITORY: 'acme/lib',
      NPM_PUBLISH: 'true',
    });
    expect(said.code).toBe(0);
    expect(said.out).toContain(
      " 1. Publish v1.2.0's tarball to npm under the dist-tag latest\n    npm publish acme-lib-1.2.0.tgz --tag latest --access public\n    NPM_PUBLISH is on.",
    );
    expect(said.out).toContain('Skipped: the DOCS_PAGES switch is off.');
    expect(said.out).toContain(
      'POST repos/acme/lib/deployments (environment production, ref v1.2.0, task marquee:promote)',
    );
    expect(said.out.endsWith('Nothing was done. Run again with --yes to do it.\n')).toBe(true);
    const json = valid(
      'plan',
      cli(lib.dir, ['plan', 'production', '--json', '--record', 'file:record.json']).out,
    );
    expect(json).toMatchObject({
      outcome: 'planned',
      facts: { ring: 'production', release: 'v1.2.0', line: 'main' },
    });
  });

  it('refuses a release that is not tagged, a ring it has not reached, and a person who may not approve', () => {
    const app = library('rings:\n  staging: {}\n  production: { after: staging, approvers: [owner] }\n');
    const said = cli(app.dir, ['plan', 'production', '--json', '--record', 'file:record.json'], {
      GITHUB_ACTOR: 'someone',
    });
    expect(said.code).toBe(1);
    expect(valid('plan', said.out)).toMatchObject({
      ok: false,
      outcome: 'refused',
      refusals: [
        { gate: 'release', says: "v1.2.0 isn't tagged yet: a release makes it first." },
        { gate: 'after', says: "v1.2.0 isn't running in staging, which production comes after." },
        { gate: 'approval', says: "@someone isn't one of production's approvers (@owner)." },
      ],
    });
  });

  it('says when the release already runs there', () => {
    const lib = library();
    lib.git('tag', '-a', 'v1.2.0', '-m', 'v1.2.0');
    writeFileSync(
      join(lib.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        releases: [],
        deployments: [
          {
            id: '1',
            environment: 'production',
            ref: 'v1.2.0',
            task: 'marquee:promote',
            payload: {},
            createdAt: '2026-12-02T10:00:00Z',
            creator: 'owner',
            state: 'success',
          },
        ],
      }),
    );
    const said = cli(lib.dir, ['plan', 'production', '--record', 'file:record.json']);
    expect(said).toMatchObject({ code: 0 });
    expect(said.out).toContain('v1.2.0 already runs in production.\n\nThere is nothing to do.');
  });

  it('refuses a ring that is not there', () => {
    const lib = library();
    expect(cli(lib.dir, ['plan', 'staging', '--record', 'file:record.json'])).toMatchObject({
      code: 2,
      err: 'There is no ring `staging`. The rings are `production`.\n',
    });
  });
});

describe('the schemas', () => {
  const folder = fileURLToPath(new URL('../schema/v1/', import.meta.url));
  const names = readdirSync(folder)
    .filter((file) => file.endsWith('.schema.json'))
    .map((file) => file.replace('.schema.json', ''));

  it.each(names)('%s compiles, with a description and the version it was added in', (name) => {
    const schema = JSON.parse(readFileSync(join(folder, `${name}.schema.json`), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(schema.$id).toBe(`https://marquee.kurvball.ca/schema/v1/${name}.schema.json`);
    expect(schema.description).toBeTruthy();
    expect(schema['x-added-in']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(() => validatorFor(name)).not.toThrow();
  });

  it.each(readdirSync(join(folder, 'samples')))('the sample %s validates', (file) => {
    valid(
      file.replace(/\.json$/, '').replace(/-.*$/, ''),
      readFileSync(join(folder, 'samples', file), 'utf8'),
    );
  });
});
