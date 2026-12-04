import { parse } from 'yaml';
import { isObject, parseJson } from '../json.ts';
import { execArgs } from '../pm.ts';
import { compareVersions, parseVersion } from '../semver.ts';
import {
  ASIDE,
  asRecord,
  type Command,
  EXPRESSION,
  type Found,
  leftAlone,
  linesOf,
  pagesUnit,
  read,
  type Repository,
  type Seen,
  type Step,
  usesOf,
  workflowsOf,
} from './workflows.ts';

export type { Found, Repository } from './workflows.ts';

export interface Detected {
  readonly config: Record<string, unknown>;
  readonly found: readonly Found[];
  readonly read: readonly string[];
}

const HASH = /['"`]([0-9a-f]{64})['"`]/g;
const NODE_FILE = /\bnode\s+(?:--\S+\s+)*([\w./-]+\.[mc]?[jt]s)\b/g;
const FORMATTER = /^(?:(?:pnpm|yarn)\s+exec\s+|npx\s+(?:--no-install\s+)?)?(?:prettier|biome|dprint)\b/;
const MARKER =
  /<Since v=|"x-added-in":|\bsince:\s*(['"])(?:\d+\.\d+\.\d+|unreleased)\1|^\s*added:\s*['"]?(?:\d+\.\d+\.\d+|unreleased)\b/m;
const MARKED = /\.(?:md|mdx|json|ya?ml)$/;
const PROSE =
  /(?:^|\/)(?:[A-Z][A-Z0-9_-]*\.mdx?|package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/;
const GUIDE = /^(.*\/)?upgrade\/(v?)(\d+)((?:\.\d+)*)\.(mdx?)$/;
const SHELL = /[\\<>;|$`]/;
const HELD = '\u{FFFC}';
const REHEARSE_GATE = '1.7.0';

interface Answering {
  readonly from: string;
  readonly args: string;
  readonly before: string;
}

interface Tool {
  readonly gate: string;
  readonly bin: string;
  readonly package: string;
  readonly check: RegExp;
  readonly answers: readonly Answering[];
}

const TOOLS: readonly Tool[] = [
  {
    gate: 'ashlar',
    bin: 'ashlar',
    package: '@kurvball/ashlar',
    check: /\bashlar\s+check\b/,
    answers: [
      {
        from: '1.8.0',
        args: 'check --gate --since {base}',
        before: 'ashlar 1.8.0 and later print the gate answer with --gate.',
      },
    ],
  },
  {
    gate: 'cast',
    bin: 'rolecast',
    package: '@kurvball/cast',
    check: /\brolecast\s+check\b/,
    answers: [
      {
        from: '1.5.0',
        args: 'check --gate --since {base} --announce-from changesets',
        before:
          'rolecast 1.5.0 and later also refuse a role change no changeset announces, with --announce-from changesets.',
      },
      {
        from: '1.3.0',
        args: 'check --gate --since {base}',
        before: 'rolecast 1.3.0 and later print the gate answer with --gate.',
      },
    ],
  },
];

const NO_BASELINE = [
  {
    path: 'ashlar.baseline.json',
    why: 'This repository passes every Ashlar rule with no baseline. Fix the breaks, and remove the file.',
  },
  {
    path: 'ashlar.config.ts',
    matches: 'baseline',
    why: 'This repository passes every Ashlar rule with no baseline, so its Ashlar config names none.',
  },
] as const;

function scriptsOf(pkg: Record<string, unknown> | null): Record<string, string> {
  return Object.fromEntries(
    Object.entries(asRecord(pkg?.scripts)).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function expanded(seen: Seen, run: string): string {
  const scripts = scriptsOf(seen.pkg);
  const named = /^(?:pnpm|yarn|npm\s+run)\s+(?:run\s+)?([\w:.-]+)$/.exec(run.trim());
  return named !== null && scripts[named[1]!] !== undefined ? scripts[named[1]!]! : run;
}

function filesRun(seen: Seen): string[] {
  const all = seen.commands.flatMap((command) =>
    [...command.run.matchAll(NODE_FILE)].map((match) => match[1]!.replace(/^\.\//, '')),
  );
  return [...new Set(all)];
}

function dependencyVersion(pkg: Record<string, unknown> | null, name: string): string | null {
  const spec = { ...asRecord(pkg?.dependencies), ...asRecord(pkg?.devDependencies) }[name];
  if (typeof spec !== 'string') return null;
  return /(\d+\.\d+\.\d+)/.exec(spec)?.[1] ?? null;
}

const atLeast = (version: string | null, least: string): boolean => {
  const have = version === null ? null : parseVersion(version);
  return have !== null && compareVersions(have, parseVersion(least)!) >= 0;
};

function rootIsPackage(seen: Seen): boolean {
  if (seen.pkg?.workspaces !== undefined) return false;
  const text = read(seen.repo.root, 'pnpm-workspace.yaml');
  if (text === null) return true;
  let parsed: unknown = null;
  try {
    parsed = parse(text);
  } catch {
    return true;
  }
  const packages = asRecord(parsed).packages;
  return (
    !Array.isArray(packages) ||
    packages.length === 0 ||
    packages.some((each) => each === '.' || each === './')
  );
}

function npmUnit(seen: Seen): Record<string, unknown> | null {
  const { pkg } = seen;
  if (pkg === null || typeof pkg.name !== 'string' || typeof pkg.version !== 'string') return null;
  const publishes = (step: Step): boolean =>
    (usesOf(step, 'changesets/action') &&
      (typeof step.with.publish === 'string' || typeof step.with['publish-script'] === 'string')) ||
    (step.run !== null &&
      /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?[\w:-]*publish\b|\bchangeset\s+publish\b/.test(step.run));
  const publisher = seen.workflows.find((workflow) => workflow.jobs.some((steps) => steps.some(publishes)));
  const hidden = pkg.private === true;
  if (hidden && publisher === undefined) return null;
  if (hidden && !rootIsPackage(seen)) {
    seen.found.push({
      what: `A private root, ${pkg.name}, over a workspace of packages`,
      from: publisher?.file ?? 'package.json',
      becomes: null,
      note: 'Marquee releases one version per repository: write the `npm` unit for the package it releases, with its `dir`.',
    });
    return null;
  }
  seen.found.push({
    what: `The npm package ${pkg.name}`,
    from: publisher?.file ?? 'package.json',
    becomes: 'units.package',
    ...(hidden
      ? {
          note: 'package.json says "private": true, so each release attaches its tarball and publishes nothing.',
        }
      : {}),
  });
  return { kind: 'npm' };
}

function packagesInside(seen: Seen): void {
  for (const file of seen.repo.files) {
    if (!/^(?:[^/]+\/){1,2}package\.json$/.test(file) || ASIDE.test(file)) continue;
    const parsed = parseJson(read(seen.repo.root, file) ?? '');
    const inside = parsed.ok && isObject(parsed.value) ? parsed.value : null;
    if (inside === null || inside.private === true || typeof inside.name !== 'string') continue;
    if (typeof inside.version !== 'string') continue;
    const dir = file.slice(0, -'/package.json'.length);
    seen.found.push({
      what: `The npm package ${inside.name} in ${dir}`,
      from: file,
      becomes: null,
      note: `Marquee releases one version per repository: an \`npm\` unit with \`dir: ${dir}\` releases it at the root's version.`,
    });
  }
}

function rehearseAction(seen: Seen, gates: Record<string, Record<string, unknown>>, taken: boolean): void {
  const found = seen.workflows.flatMap((workflow) =>
    workflow.jobs.flatMap((steps) =>
      steps
        .filter((step) => usesOf(step, 'kurvball/rehearse'))
        .map((step) => ({ step, file: workflow.file })),
    ),
  )[0];
  if (found === undefined) return;
  const input = (name: string, fallback: string): string => {
    const value = found.step.with[name];
    return typeof value === 'string' || typeof value === 'boolean' ? String(value) : fallback;
  };
  const note =
    input('comment', 'true') === 'false'
      ? {}
      : {
          note: 'It posts its own comment: set its `comment: false`, so the family report is the one comment.',
        };
  const words = [
    input('scenarios', ''),
    input('working-directory', '.'),
    input('announce-from', 'changesets'),
  ];
  const installed = atLeast(dependencyVersion(seen.pkg, '@kurvball/rehearse'), REHEARSE_GATE);
  const plain =
    !words.some((word) => SHELL.test(word) || /\$\{\{/.test(word)) &&
    words[1] === '.' &&
    /^[\w-]*$/.test(words[2]!);
  if (taken || !plain || !installed) {
    const why = taken
      ? (note.note ?? null)
      : !plain
        ? 'It reads more than init carries over: write the gate yourself.'
        : `The gate runs the rehearse in this repository: add @kurvball/rehearse ${REHEARSE_GATE} or later as a dev dependency, then write the gate.`;
    seen.found.push({
      what: "Rehearse's PR Action",
      from: found.file,
      becomes: null,
      ...(why === null ? {} : { note: why }),
    });
    return;
  }
  const from = input('announce-from', 'changesets');
  const scenarios = words[0]!
    .split(/\s+/)
    .filter(Boolean)
    .map((each) => `'${each.replaceAll("'", '')}'`);
  gates.rehearse = {
    at: ['pr'],
    run: [
      `${execArgs(seen.repo.manager, 'rehearse', []).join(' ')} compare --base {base}`,
      ...(input('affected', 'true') === 'true' ? ['--affected'] : []),
      ...(from === '' ? [] : [`--announce-from ${from}`]),
      ...scenarios,
      '--gate',
    ].join(' '),
  };
  seen.found.push({ what: "Rehearse's PR Action", from: found.file, becomes: 'gates.rehearse', ...note });
}

function rehearseGate(seen: Seen, gates: Record<string, Record<string, unknown>>): void {
  const compare = seen.commands
    .filter((command) => /\brehearse\s+compare\b/.test(command.run))
    .toSorted((a, b) => Number(/--base\b/.test(b.run)) - Number(/--base\b/.test(a.run)))[0];
  rehearseAction(seen, gates, compare !== undefined);
  if (compare === undefined) return;
  const line = compare.run
    .replace(/[ \t]*\\\r?\n\s*/g, ' ')
    .replace(EXPRESSION, HELD)
    .split('\n')
    .find((each) => /\brehearse\s+compare\b/.test(each))!;
  const tail = /\brehearse\s+compare\b(.*)$/.exec(line)![1]!.split(/\s(?:&&|\|\|)\s/)[0]!;
  const plain = /--base(?:=|\s+)[\w./\-\u{FFFC}]+(?=\s|$)/u;
  const rest = tail.replace(plain, '');
  const left = (/--base\b/.test(tail) && !plain.test(tail)) || SHELL.test(rest) || rest.includes(HELD);
  const version = dependencyVersion(seen.pkg, '@kurvball/rehearse');
  const gated = atLeast(version, REHEARSE_GATE);
  seen.found.push({
    what: '`rehearse compare`',
    from: compare.from,
    becomes: left ? null : 'gates.rehearse',
    ...(left
      ? { note: 'It reads a GitHub expression or the shell besides a plain base: write the gate yourself.' }
      : gated
        ? {}
        : { note: `rehearse ${REHEARSE_GATE} and later print the gate answer with --gate.` }),
  });
  if (left) return;
  const based = (plain.test(tail) ? tail.replace(plain, '--base {base}') : ` --base {base}${tail}`)
    .replace(/\s--(?:json|gate)\b/g, '')
    .trimEnd();
  gates.rehearse = {
    at: ['pr'],
    run: `${execArgs(seen.repo.manager, 'rehearse', []).join(' ')} compare${based} ${gated ? '--gate' : '--json'}`,
  };
}

function toolGates(seen: Seen): Record<string, Record<string, unknown>> {
  const gates: Record<string, Record<string, unknown>> = {};
  const bins = Object.keys(asRecord(seen.pkg?.bin));
  for (const tool of TOOLS) {
    const self = bins.includes(tool.bin);
    const direct = seen.commands.find((command) => tool.check.test(command.run));
    const own = self
      ? seen.commands
          .map((command) => ({ command, match: /\bnode\s+(\S*cli\.[mc]?[jt]s)\s+check\b/.exec(command.run) }))
          .find((each) => each.match !== null)
      : undefined;
    const from = own?.command ?? direct;
    if (from === undefined) continue;
    const ownFile = own?.match?.[1];
    const runner =
      ownFile === undefined ? execArgs(seen.repo.manager, tool.bin, []).join(' ') : `node ${ownFile}`;
    const version = self ? String(seen.pkg?.version ?? '') : dependencyVersion(seen.pkg, tool.package);
    const at = tool.answers.findIndex((each) => atLeast(version, each.from));
    const chosen = at === -1 ? tool.answers.length : at;
    const args = tool.answers[chosen]?.args ?? 'check --json';
    gates[tool.gate] = { at: ['pr'], run: `${runner} ${args}` };
    seen.found.push({
      what: `\`${tool.bin} check\``,
      from: from.from,
      becomes: `gates.${tool.gate}`,
      ...(chosen > 0 ? { note: tool.answers[chosen - 1]!.before } : {}),
    });
  }
  rehearseGate(seen, gates);
  return gates;
}

interface BuiltIns {
  readonly reserved: string[];
  readonly forbid: Record<string, string>[];
  readonly upgradeDir: { dir: string; from: string } | null;
}

function builtIns(seen: Seen): BuiltIns {
  const status = seen.commands.find((command) => /\bchangeset\s+status\b/.test(command.run));
  if (status !== undefined)
    seen.found.push({
      what: '`changeset status`',
      from: status.from,
      becomes: 'the changeset gate, built in',
    });
  let reserved: string[] = [];
  let upgradeDir: { dir: string; from: string } | null = null;
  let forbid: Record<string, string>[] = [];
  for (const file of filesRun(seen)) {
    const text = read(seen.repo.root, file);
    if (text === null) continue;
    const hashes = [...new Set([...text.matchAll(HASH)].map((match) => match[1]!))];
    const guards = /createHash\(\s*['"]sha256['"]\s*\)/.test(text) && /reserved|private/i.test(text);
    if (hashes.length > 0 && guards && reserved.length === 0) {
      reserved = hashes;
      seen.found.push({
        what: `${hashes.length} reserved ${hashes.length === 1 ? 'name' : 'names'}, as SHA-256 hashes`,
        from: file,
        becomes: 'names.reserved, read by marquee names and the names gate',
      });
    }
    const dir = /['"`]([\w./-]*upgrade\/)['"`]/.exec(text)?.[1];
    if (dir !== undefined && upgradeDir === null) upgradeDir = { dir: dir.replace(/^\.\//, ''), from: file };
    if (forbid.length === 0 && text.includes('ashlar.baseline.json')) {
      forbid = NO_BASELINE.map((rule) => ({ ...rule }));
      seen.found.push({ what: 'The rule that Ashlar runs with no baseline', from: file, becomes: 'forbid' });
    }
  }
  return { reserved, forbid, upgradeDir };
}

function familyOf(seen: Seen): Record<string, string>[] {
  const all = { ...asRecord(seen.pkg?.dependencies), ...asRecord(seen.pkg?.devDependencies) };
  return Object.entries(all).flatMap(([name, spec]) => {
    const match =
      typeof spec === 'string'
        ? /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/download\//.exec(spec)
        : null;
    if (match === null) return [];
    seen.found.push({
      what: `${name}, installed from ${match[1]!}'s release tarball`,
      from: 'package.json',
      becomes: 'family',
    });
    return [{ package: name, repository: match[1]! }];
  });
}

function versionScript(seen: Seen): Command | null {
  for (const workflow of seen.workflows)
    for (const steps of workflow.jobs)
      for (const step of steps) {
        if (!usesOf(step, 'changesets/action')) continue;
        for (const input of ['version-script', 'version']) {
          const script = step.with[input];
          if (typeof script === 'string')
            return { run: expanded(seen, script), from: `${workflow.file}, its ${input}` };
        }
      }
  const script = scriptsOf(seen.pkg)['release:version'];
  return script === undefined
    ? null
    : { run: expanded(seen, script), from: 'package.json scripts.release:version' };
}

function changelogOf(seen: Seen): { format: string | null; targets: string[] } {
  const script = versionScript(seen);
  if (script === null) return { format: null, targets: [] };
  const pieces = script.run.split('&&').map((piece) => piece.trim());
  const format = pieces.find((piece) => FORMATTER.test(piece)) ?? null;
  if (format !== null)
    seen.found.push({
      what: `\`${format}\` after the version`,
      from: script.from,
      becomes: 'changelog.format',
    });
  for (const piece of pieces) {
    if (piece === format || /^(?:(?:pnpm|yarn)\s+exec\s+|npx\s+)?changeset\s+version\b/.test(piece)) continue;
    seen.found.push({
      what: `\`${piece}\` in the version script`,
      from: script.from,
      becomes: null,
      note: 'marquee version writes the changelog and stamps docs.since itself: check what this does before you drop it.',
    });
  }
  const targets =
    format === null
      ? []
      : format
          .split(/\s+/)
          .slice(1)
          .filter(
            (word) => !word.startsWith('-') && !/[*.]$|^\.$|^(?:CHANGELOG\.md|package\.json)$/.test(word),
          );
  return { format, targets };
}

function upgradeOf(seen: Seen, script: { dir: string; from: string } | null): string | null {
  const guides = seen.repo.files
    .map((file) => ({ file, match: GUIDE.exec(file) }))
    .filter((each) => each.match !== null)
    .toSorted((a, b) => Number(b.match![3]) - Number(a.match![3]));
  const newest = guides[0];
  if (newest !== undefined) {
    const [, dir = '', v, , rest, ext] = newest.match!;
    const pattern = `${dir}upgrade/${v}{major}${rest}.${ext}`;
    seen.found.push({
      what: 'Upgrade guides, one per major',
      from: newest.file,
      becomes: `docs.upgrade: ${pattern}`,
    });
    return pattern;
  }
  if (script === null) return null;
  const mdx = seen.repo.files.some(
    (file) => file.startsWith(script.dir.replace(/upgrade\/$/, '')) && file.endsWith('.mdx'),
  );
  const pattern = `${script.dir}v{major}.${mdx ? 'mdx' : 'md'}`;
  seen.found.push({
    what: 'The rule that a major change brings its upgrade guide',
    from: script.from,
    becomes: `docs.upgrade: ${pattern}`,
    note: `No guide is in ${script.dir} yet, so each is named v{major}.`,
  });
  return pattern;
}

function holder(file: string): string {
  const content = /^(.*?\bsrc\/content\/docs)\//.exec(file);
  if (content !== null) return content[1]!;
  const schema = /^(schema\/v\d+)\//.exec(file);
  if (schema !== null) return schema[1]!;
  const parts = file.split('/');
  return parts.length >= 3 ? parts.slice(0, 2).join('/') : file;
}

function sinceOf(seen: Seen, targets: readonly string[]): string[] {
  const { root, files } = seen.repo;
  const marked = (file: string): boolean => MARKER.test(read(root, file) ?? '');
  const sinceFiles = files.filter((file) => /(?:^|\/)since\.json$/.test(file) && !ASIDE.test(file));
  const held = files
    .filter((file) => MARKED.test(file) && !ASIDE.test(file) && !PROSE.test(file))
    .filter(marked)
    .map(holder);
  const named = targets.filter((target) => {
    const inside = files.filter((file) => file === target || file.startsWith(`${target}/`));
    return inside.some((file) => file === target || MARKED.test(file)) && inside.some(marked);
  });
  const all = [...new Set([...sinceFiles, ...named, ...held])];
  const kept = all.filter((path) => !all.some((other) => other !== path && path.startsWith(`${other}/`)));
  const ordered = [
    ...sinceFiles.filter((file) => kept.includes(file)),
    ...kept.filter((p) => !sinceFiles.includes(p)).toSorted(),
  ];
  if (ordered.length > 0)
    seen.found.push({
      what: `Pages and files that say which version added something: ${ordered.join(', ')}`,
      from: ordered[0]!,
      becomes: 'docs.since, stamped by marquee version',
    });
  return ordered;
}

export function detect(repo: Repository, found: Found[] = []): Detected {
  const text = read(repo.root, 'package.json');
  const parsed = text === null ? null : parseJson(text);
  const pkg = parsed?.ok && isObject(parsed.value) ? parsed.value : null;
  const workflows = workflowsOf(repo, found);
  const commands: Command[] = [
    ...workflows.flatMap((workflow) =>
      workflow.jobs.flatMap((steps) =>
        steps.flatMap((step) => (step.run === null ? [] : [{ run: step.run, from: workflow.file }])),
      ),
    ),
    ...Object.entries(scriptsOf(pkg)).map(([name, run]) => ({ run, from: `package.json scripts.${name}` })),
  ];
  const seen: Seen = { repo, pkg, workflows, commands, found };
  const config: Record<string, unknown> = {};
  const lines = linesOf(seen);
  if (lines !== null) config.lines = lines;
  const npm = npmUnit(seen);
  packagesInside(seen);
  const pages = pagesUnit(seen);
  if (npm !== null || pages !== null)
    config.units = { ...(npm === null ? {} : { package: npm }), ...(pages === null ? {} : { docs: pages }) };
  const gates = toolGates(seen);
  if (Object.keys(gates).length > 0) config.gates = gates;
  const { reserved, forbid, upgradeDir } = builtIns(seen);
  if (reserved.length > 0) config.names = { reserved };
  if (forbid.length > 0) config.forbid = forbid;
  const family = familyOf(seen);
  if (family.length > 0) config.family = family;
  const { format, targets } = changelogOf(seen);
  if (format !== null) config.changelog = { format };
  const upgrade = upgradeOf(seen, upgradeDir);
  const since = sinceOf(seen, targets);
  if (upgrade !== null || since.length > 0)
    config.docs = { ...(upgrade === null ? {} : { upgrade }), ...(since.length === 0 ? {} : { since }) };
  leftAlone(seen);
  const sources = [...(pkg === null ? [] : ['package.json']), ...workflows.map((workflow) => workflow.file)];
  return { config, found, read: sources };
}
