import { channelFile } from '../pieces/feed.ts';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseDocument } from 'yaml';
import { MarqueeError } from '../errors.ts';
import { problemsOf, validatorFor } from './schema.ts';
import type {
  Config,
  Custody,
  FamilyDependency,
  Forbid,
  Gate,
  MigrationKind,
  Moment,
  Ring,
  RingDesktop,
  Target,
  Unit,
} from './types.ts';

export const CONFIG_FILE = 'marquee.yaml';

type Raw = Record<string, unknown>;

export function findConfig(start: string, explicit?: string): string {
  if (explicit !== undefined) {
    const file = isAbsolute(explicit) ? explicit : resolve(start, explicit);
    if (!existsSync(file)) throw new MarqueeError('config', `There is no config file at ${file}.`);
    return file;
  }
  let folder = resolve(start);
  for (;;) {
    const file = join(folder, CONFIG_FILE);
    if (existsSync(file)) return file;
    const up = dirname(folder);
    if (up === folder || existsSync(join(folder, '.git'))) break;
    folder = up;
  }
  throw new MarqueeError(
    'config',
    `There is no ${CONFIG_FILE} in ${resolve(start)} or the folders above it, up to the repository's root. Write one, or pass --config <file>.`,
  );
}

function parsed(file: string): Raw {
  const document = parseDocument(readFileSync(file, 'utf8'), { uniqueKeys: true, prettyErrors: true });
  if (document.errors.length > 0) {
    const first = document.errors[0]!;
    throw new MarqueeError('config', `${file} isn't valid YAML: ${first.message.split('\n')[0]}`);
  }
  const value = document.toJS() as unknown;
  if (value === null || value === undefined) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new MarqueeError('config', `${file} should hold a map of keys, such as \`units:\` and \`rings:\`.`);
  }
  return value as Raw;
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const strs = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

const needsOf = (value: unknown): Record<string, string[]> =>
  Array.isArray(value)
    ? { '*': strs(value) }
    : Object.fromEntries(
        Object.entries((value ?? {}) as Record<string, unknown>).map(([os, names]) => [os, strs(names)]),
      );
const entries = (value: unknown): [string, Raw][] =>
  value && typeof value === 'object' ? (Object.entries(value) as [string, Raw][]) : [];

function unitOf(name: string, raw: Raw): Unit {
  const paths = strs(raw.paths);
  const kind = raw.kind as Unit['kind'];
  switch (kind) {
    case 'npm':
      return { kind, name, paths, dir: str(raw.dir) ?? '.' };
    case 'pages':
      return {
        kind,
        name,
        paths,
        build: String(raw.build),
        out: String(raw.out),
        domain: str(raw.domain),
        frozen: raw.frozen !== false,
      };
    case 'image':
      return { kind, name, paths, build: String(raw.build) };
    case 'electron':
    case 'tauri': {
      const sign = raw.sign as Raw | undefined;
      return {
        kind,
        name,
        paths,
        identities: strs(raw.identities),
        targets: strs(raw.targets),
        build: String(raw.build),
        out: String(raw.out),
        sign: sign
          ? { run: String(sign.run), custody: String(sign.custody), needs: needsOf(sign.needs) }
          : null,
      };
    }
    case 'migrations': {
      const manifest = raw.manifest as Raw | undefined;
      return {
        kind,
        name,
        paths,
        dir: str(raw.dir),
        manifest: manifest
          ? {
              file: String(manifest.file),
              list: String(manifest.list),
              name: String(manifest.name),
              checksum: str(manifest.checksum),
              path: str(manifest.path),
            }
          : null,
        kinds: (raw.kinds ?? {}) as Record<string, MigrationKind>,
        needs: (raw.needs ?? {}) as Record<string, string>,
        orderCheck: str(raw['order-check']),
        previousCheck: str(raw['previous-check']),
      };
    }
    case 'store':
      return { kind, name, paths, sample: String(raw.sample), check: String(raw.check) };
    default:
      return { kind: 'files', name, paths, build: str(raw.build), out: String(raw.out) };
  }
}

function ringOf(name: string, raw: Raw): Ring {
  const desktop = raw.desktop as Raw | undefined;
  return {
    name,
    after: str(raw.after),
    approvers: strs(raw.approvers),
    hotfix: raw.hotfix === true,
    gates: strs(raw.gates),
    servers: str(raw.servers),
    database: str(raw.database),
    desktop: desktop
      ? ({
          unit: String(desktop.unit),
          identity: String(desktop.identity),
          channels: strs(desktop.channels),
          feed: String(desktop.feed),
        } satisfies RingDesktop)
      : null,
    input: str(raw.input),
    previews: typeof raw.previews === 'string' ? [raw.previews] : strs(raw.previews),
  };
}

function targetOf(name: string, raw: Raw): Target {
  const { adapter, ...options } = raw;
  return { name, adapter: String(adapter), options };
}

function gateOf(name: string, raw: Raw): Gate {
  return {
    name,
    at: strs(raw.at) as Moment[],
    run: String(raw.run),
    rings: Array.isArray(raw.rings) ? strs(raw.rings) : null,
  };
}

function normalized(file: string, raw: Raw): Config {
  const lines = (raw.lines ?? {}) as Raw;
  const names = (raw.names ?? {}) as Raw;
  const changelog = (raw.changelog ?? {}) as Raw;
  const docs = (raw.docs ?? {}) as Raw;
  const told = raw.told as Raw | undefined;
  const rings = entries(raw.rings).map(([name, ring]) => ringOf(name, ring));
  return {
    file,
    root: dirname(file),
    repository: str(raw.repository),
    versionFile: str(raw['version-file']) ?? 'package.json',
    tag: str(raw.tag) ?? 'v{version}',
    lines: {
      main: str(lines.main) ?? 'main',
      release: str(lines.release),
      fixLands: lines['fix-lands'] === 'line' ? 'line' : 'main',
    },
    units: entries(raw.units).map(([name, unit]) => unitOf(name, unit)),
    rings: rings.length > 0 ? rings : [ringOf('production', {})],
    implicitRing: rings.length === 0,
    targets: entries(raw.targets).map(([name, target]) => targetOf(name, target)),
    gates: entries(raw.gates).map(([name, gate]) => gateOf(name, gate)),
    names: strs(names.reserved),
    forbid: (Array.isArray(raw.forbid) ? raw.forbid : []).map((each: Raw): Forbid => ({
      path: String(each.path),
      matches: str(each.matches),
      why: String(each.why),
    })),
    custody: entries(raw.custody).map(([name, each]): Custody => ({
      name,
      adapter: each.adapter as Custody['adapter'],
      environment: str(each.environment),
      project: str(each.project),
    })),
    family: (Array.isArray(raw.family) ? raw.family : []).map((each: Raw): FamilyDependency => ({
      package: String(each.package),
      repository: String(each.repository),
    })),
    told: told ? String(told.run) : null,
    desktopMinimum: str(raw['desktop-minimum']),
    changelog: { file: str(changelog.file) ?? 'CHANGELOG.md', format: str(changelog.format) },
    docs: { upgrade: str(docs.upgrade), since: strs(docs.since) },
  };
}

function crossProblems(config: Config): string[] {
  const problems: string[] = [];
  const ring = new Map(config.rings.map((each, i) => [each.name, i]));
  const unit = new Map(config.units.map((each) => [each.name, each]));
  const target = new Map(config.targets.map((each) => [each.name, each]));
  const gate = new Map(config.gates.map((each) => [each.name, each]));
  const custody = new Set(config.custody.map((each) => each.name));
  const adapterOf = (name: string | null, wants: readonly string[], at: string): void => {
    if (name === null) return;
    const found = target.get(name);
    if (!found) problems.push(`\`${at}\` names the target \`${name}\`, which \`targets\` doesn't hold.`);
    else if (!wants.includes(found.adapter))
      problems.push(
        `\`${at}\` names \`${name}\`, a \`${found.adapter}\` target; it needs ${wants.map((w) => `\`${w}\``).join(' or ')}.`,
      );
  };
  config.rings.forEach((each, i) => {
    const at = `rings.${each.name}`;
    if (each.after !== null) {
      const before = ring.get(each.after);
      if (before === undefined) problems.push(`\`${at}.after\` names \`${each.after}\`, which isn't a ring.`);
      else if (before >= i)
        problems.push(
          `\`${at}.after\` names \`${each.after}\`, which comes after it: list rings in the order a release moves.`,
        );
    }
    for (const name of each.gates) {
      const found = gate.get(name);
      if (!found) problems.push(`\`${at}.gates\` names \`${name}\`, which \`gates\` doesn't hold.`);
      else if (!found.at.includes('ring'))
        problems.push(`\`${at}.gates\` names \`${name}\`, whose \`at\` lacks \`ring\`.`);
    }
    adapterOf(each.servers, ['cloud-run'], `${at}.servers`);
    for (const name of each.previews) adapterOf(name, ['fly'], `${at}.previews`);
    adapterOf(each.database, ['postgres'], `${at}.database`);
    if (each.desktop) {
      const found = unit.get(each.desktop.unit);
      if (!found || (found.kind !== 'electron' && found.kind !== 'tauri'))
        problems.push(
          `\`${at}.desktop.unit\` names \`${each.desktop.unit}\`, which isn't an \`electron\` or \`tauri\` unit.`,
        );
      else if (!found.identities.includes(each.desktop.identity))
        problems.push(
          `\`${at}.desktop.identity\` is \`${each.desktop.identity}\`, which unit \`${found.name}\` doesn't list.`,
        );
      adapterOf(
        each.desktop.feed,
        found?.kind === 'tauri' ? ['tauri-feed'] : ['electron-feed'],
        `${at}.desktop.feed`,
      );
    }
  });
  const previewing = config.rings.filter((each) => each.previews.length > 0);
  if (previewing.length > 1)
    problems.push(
      `\`rings.${previewing[1]!.name}.previews\` previews pull requests, and so does \`rings.${previewing[0]!.name}\`: one ring at most has previews.`,
    );
  for (const each of config.targets.filter((one) => one.adapter === 'fly')) {
    const secrets = Array.isArray(each.options.secrets) ? each.options.secrets : [];
    const named = typeof each.options.custody === 'string' ? each.options.custody : null;
    if (secrets.length > 0 && named === null)
      problems.push(
        `\`targets.${each.name}.secrets\` names secrets, and the target names no \`custody\` to take them from.`,
      );
    if (named !== null && !custody.has(named))
      problems.push(`\`targets.${each.name}.custody\` names \`${named}\`, which \`custody\` doesn't hold.`);
    const clashes = ['config', 'secrets'].filter((key) => each.options[key] !== undefined);
    if (typeof each.options.folder === 'string' && clashes.length > 0)
      problems.push(
        `\`targets.${each.name}.folder\` serves a folder of plain files with Marquee's own server, which takes no ${clashes.map((key) => `\`${key}\``).join(' or ')}: drop ${clashes.length === 1 ? 'it' : 'them'}, or the folder.`,
      );
  }
  for (const each of config.gates) {
    for (const name of each.rings ?? []) {
      if (!ring.has(name))
        problems.push(`\`gates.${each.name}.rings\` names \`${name}\`, which isn't a ring.`);
    }
  }
  for (const each of config.custody) {
    if (each.adapter === 'github-environment' && each.environment === null)
      problems.push(
        `\`custody.${each.name}\` is a \`github-environment\` custody, and names no \`environment\`.`,
      );
    if (each.adapter === 'secret-manager' && each.project === null)
      problems.push(`\`custody.${each.name}\` is a \`secret-manager\` custody, and names no \`project\`.`);
  }
  for (const each of config.units) {
    if (each.kind === 'electron' || each.kind === 'tauri') {
      const files = new Map<string, string>();
      for (const named of each.targets) {
        const file = channelFile('<channel>', named);
        const other = files.get(file);
        if (other !== undefined)
          problems.push(
            `\`units.${each.name}.targets\` has ${other} and ${named}, which would share ${file}: build one of them, or one app for both.`,
          );
        files.set(file, named);
      }
    }
    if ((each.kind === 'electron' || each.kind === 'tauri') && each.sign && !custody.has(each.sign.custody))
      problems.push(
        `\`units.${each.name}.sign.custody\` names \`${each.sign.custody}\`, which \`custody\` doesn't hold.`,
      );
    if (each.kind === 'migrations' && (each.dir === null) === (each.manifest === null))
      problems.push(`\`units.${each.name}\` needs exactly one of \`dir\` and \`manifest\`.`);
  }
  if (config.lines.release !== null && /\{(?!major\}|minor\})[^}]*\}/.test(config.lines.release))
    problems.push('`lines.release` may hold only `{major}` and `{minor}`.');
  return problems;
}

export function configFrom(file: string, raw: Raw): Config {
  const validate = validatorFor('config');
  if (!validate(raw)) {
    const problems = problemsOf(validate.errors);
    throw new MarqueeError(
      'config',
      [
        `${file} has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}:`,
        ...problems.map((p) => `- ${p}`),
      ].join('\n'),
    );
  }
  const config = normalized(file, raw);
  const problems = crossProblems(config);
  if (problems.length > 0) {
    throw new MarqueeError(
      'config',
      [
        `${file} has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}:`,
        ...problems.map((p) => `- ${p}`),
      ].join('\n'),
    );
  }
  return config;
}

export function loadConfig(start: string, explicit?: string): Config {
  const file = findConfig(start, explicit);
  return configFrom(file, parsed(file));
}
