import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { configFrom, findConfig, loadConfig } from '../src/config/load.ts';

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));

function folderWith(text: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'marquee-config-'));
  folders.push(folder);
  writeFileSync(join(folder, 'marquee.yaml'), text);
  return folder;
}

const refusal = (text: string): string => {
  try {
    configFrom('marquee.yaml', parse(text) as Record<string, unknown>);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('the config was taken');
};

describe('a config', () => {
  it('fills in what a library leaves out', () => {
    const config = loadConfig(folderWith('units:\n  package: { kind: npm }\n'));
    expect(config.tag).toBe('v{version}');
    expect(config.versionFile).toBe('package.json');
    expect(config.lines).toEqual({ main: 'main', release: null, fixLands: 'main' });
    expect(config.implicitRing).toBe(true);
    expect(config.rings.map((ring) => ring.name)).toEqual(['production']);
    expect(config.units).toEqual([{ kind: 'npm', name: 'package', paths: [], dir: '.' }]);
  });

  it('takes an empty file as a project with nothing adopted', () => {
    const config = loadConfig(folderWith(''));
    expect(config.units).toEqual([]);
    expect(config.rings.map((ring) => ring.name)).toEqual(['production']);
  });

  it('keeps rings in the order the file lists them', () => {
    const config = loadConfig(
      folderWith(
        'rings:\n  staging: {}\n  beta: { after: staging, hotfix: true }\n  production: { after: beta, approvers: [owner] }\n',
      ),
    );
    expect(config.implicitRing).toBe(false);
    expect(config.rings.map((ring) => [ring.name, ring.after, ring.hotfix])).toEqual([
      ['staging', null, false],
      ['beta', 'staging', true],
      ['production', 'beta', false],
    ]);
  });

  it('is found in the folder above, up to the repository root', () => {
    const folder = folderWith('units: {}\n');
    mkdirSync(join(folder, 'packages', 'deep'), { recursive: true });
    expect(findConfig(join(folder, 'packages', 'deep'))).toBe(join(folder, 'marquee.yaml'));
  });

  it('says where to write one when there is none', () => {
    const folder = mkdtempSync(join(tmpdir(), 'marquee-config-'));
    folders.push(folder);
    mkdirSync(join(folder, '.git'));
    expect(() => findConfig(folder)).toThrow(
      /There is no marquee.yaml in .* Write one, or pass --config <file>./,
    );
  });
});

describe('a config Marquee refuses', () => {
  it.each([
    ['an unknown key', 'unit: {}', "`the file` has `unit`, which Marquee doesn't know."],
    [
      'an unknown kind',
      'units:\n  api: { kind: docker }',
      "`units.api` has kind `docker`, which Marquee doesn't know.",
    ],
    ['a missing key', 'units:\n  docs: { kind: pages, out: dist }', '`units.docs` needs `build`.'],
    [
      'a key of another kind',
      'units:\n  package: { kind: npm, build: x }',
      "`units.package` has `build`, which Marquee doesn't know.",
    ],
    [
      'a wrong type',
      'rings:\n  production: { approvers: owner }',
      '`rings.production.approvers` should be a list.',
    ],
    [
      'a wrong value',
      'lines: { fix-lands: both }',
      '`lines.fix-lands` is `both`; it can be `main` or `line`.',
    ],
    [
      'a bad hash',
      'names: { reserved: [abc] }',
      "`names.reserved[0]` is `abc`, which isn't the form it needs.",
    ],
    [
      'a bad name',
      'rings:\n  Production: {}',
      '`rings` has the key `Production`; keys there are lowercase words joined by hyphens.',
    ],
    ['an empty list', 'gates:\n  a: { at: [], run: x }', '`gates.a.at` is empty.'],
  ])('%s', (_what, text, says) => {
    expect(refusal(text)).toContain(says);
  });

  it.each([
    [
      'a ring after one that is not there',
      'rings:\n  production: { after: staging }',
      "`rings.production.after` names `staging`, which isn't a ring.",
    ],
    [
      'rings out of order',
      'rings:\n  production: { after: staging }\n  staging: {}',
      'which comes after it: list rings in the order a release moves.',
    ],
    [
      'a ring gate with no ring moment',
      'gates:\n  smoke: { at: [pr], run: x }\nrings:\n  production: { gates: [smoke] }',
      'names `smoke`, whose `at` lacks `ring`.',
    ],
    [
      'a gate for no ring',
      'gates:\n  smoke: { at: [ring], run: x, rings: [beta] }',
      "`gates.smoke.rings` names `beta`, which isn't a ring.",
    ],
    [
      'servers on a missing target',
      'rings:\n  production: { servers: run }',
      "`rings.production.servers` names the target `run`, which `targets` doesn't hold.",
    ],
    [
      'a desktop identity the unit lacks',
      'units:\n  app: { kind: electron, identities: [prod], targets: [linux-x64], build: b, out: o }\ntargets:\n  feed: { adapter: electron-feed, store: dir, path: feed }\nrings:\n  production: { desktop: { unit: app, identity: beta, channels: [stable], feed: feed } }',
      '`rings.production.desktop.identity` is `beta`, which unit `app` doesn',
    ],
    [
      'a desktop on the wrong feed',
      'units:\n  app: { kind: electron, identities: [prod], targets: [linux-x64], build: b, out: o }\ntargets:\n  feed: { adapter: tauri-feed, store: dir, path: feed }\nrings:\n  production: { desktop: { unit: app, identity: prod, channels: [stable], feed: feed } }',
      'a `tauri-feed` target; it needs `electron-feed`.',
    ],
    [
      'signing with no custody',
      'units:\n  app: { kind: electron, identities: [prod], targets: [linux-x64], build: b, out: o, sign: { run: s, custody: vault, needs: [KEY] } }',
      "`units.app.sign.custody` names `vault`, which `custody` doesn't hold.",
    ],
    [
      'migrations with two sources',
      'units:\n  db: { kind: migrations, dir: sql, manifest: { file: m.json, list: l, name: n } }',
      'needs exactly one of `dir` and `manifest`.',
    ],
    [
      'a line with another placeholder',
      "lines: { release: 'release/{major}.{patch}' }",
      '`lines.release` may hold only `{major}` and `{minor}`.',
    ],
  ])('%s', (_what, text, says) => {
    expect(refusal(text)).toContain(says);
  });

  it('counts its problems', () => {
    expect(refusal('unit: {}\nlines: { fix-lands: both }')).toMatch(/^marquee.yaml has 2 problems:\n- /);
  });

  it('refuses YAML that is not valid, or keys given twice', () => {
    expect(() => loadConfig(folderWith('units: [\n'))).toThrow(/isn't valid YAML/);
    expect(() => loadConfig(folderWith('units: {}\nunits: {}\n'))).toThrow(/isn't valid YAML/);
    expect(() => loadConfig(folderWith('- a\n- b\n'))).toThrow(/should hold a map of keys/);
  });
});
