import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { isObject, parseJson } from '../json.ts';
import { execArgs, type Manager } from '../pm.ts';
import { compareVersions, parseVersion } from '../semver.ts';

export interface Found {
  readonly what: string;
  readonly from: string;
  readonly becomes: string | null;
  readonly note?: string;
}

export interface Repository {
  readonly root: string;
  readonly files: readonly string[];
  readonly remote: readonly string[];
  readonly main: string;
  readonly manager: Manager;
}

export interface Detected {
  readonly config: Record<string, unknown>;
  readonly found: readonly Found[];
  readonly read: readonly string[];
}

interface Step {
  readonly run: string | null;
  readonly uses: string | null;
  readonly with: Readonly<Record<string, unknown>>;
}

interface Workflow {
  readonly file: string;
  readonly branches: readonly string[];
  readonly jobs: readonly (readonly Step[])[];
}

interface Command {
  readonly run: string;
  readonly from: string;
}

interface Seen {
  readonly repo: Repository;
  readonly pkg: Record<string, unknown> | null;
  readonly workflows: readonly Workflow[];
  readonly commands: readonly Command[];
  readonly found: Found[];
}

const HASH = /['"`]([0-9a-f]{64})['"`]/g;
const NODE_FILE = /\bnode\s+(?:--\S+\s+)*([\w./-]+\.[mc]?[jt]s)\b/g;
const INSTALL = /^(?:(?:pnpm|npm|yarn)\s+(?:install|ci)\b|corepack\b)/;
const FORMATTER = /^(?:(?:pnpm|yarn)\s+exec\s+|npx\s+(?:--no-install\s+)?)?(?:prettier|biome|dprint)\b/;
const MARKER =
  /<Since v=|"x-added-in":|\bsince:\s*['"]?(?:\d+\.\d+\.\d+|unreleased)\b|^\s*added:\s*['"]?(?:\d+\.\d+\.\d+|unreleased)\b/m;
const MARKED = /\.(?:md|mdx|json|ya?ml)$/;
const ASIDE = /(?:^|\/)(?:node_modules|test|tests|fixtures|__fixtures__|\.changeset)\//;
const EXPRESSION = /\$\{\{.*?\}\}/g;
const PROSE = /(?:^|\/)(?:[A-Z][A-Z0-9_-]*\.mdx?|package\.json)$/;
const GUIDE = /^(.*\/)?upgrade\/(v?)(\d+)((?:\.\d+)*)\.(mdx?)$/;

const TOOLS = [
  { name: 'ashlar', package: '@kurvball/ashlar', check: /\bashlar\s+check\b/, gate: '1.8.0' },
] as const;

const asRecord = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});
const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : [];
const usesOf = (step: Step, action: string): boolean => step.uses?.split('@')[0] === action;

function read(root: string, file: string): string | null {
  const path = join(root, file);
  return existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : null;
}

function workflowsOf(repo: Repository, found: Found[]): Workflow[] {
  return repo.files
    .filter((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file))
    .toSorted()
    .flatMap((file) => {
      let parsed: unknown = null;
      try {
        parsed = parse(read(repo.root, file) ?? '');
      } catch {
        found.push({ what: "A workflow that isn't YAML", from: file, becomes: null });
        return [];
      }
      if (!isObject(parsed)) return [];
      const push = asRecord(asRecord(parsed.on).push);
      const jobs = Object.values(asRecord(parsed.jobs)).map((job) => {
        const steps = asRecord(job).steps;
        return (Array.isArray(steps) ? steps : []).map((step): Step => {
          const each = asRecord(step);
          return {
            run: typeof each.run === 'string' ? each.run : null,
            uses: typeof each.uses === 'string' ? each.uses : null,
            with: asRecord(each.with),
          };
        });
      });
      return [{ file, branches: listOf(push.branches), jobs }];
    });
}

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

function filesRun(seen: Seen): { file: string; from: string }[] {
  const all = seen.commands.flatMap((command) =>
    [...command.run.matchAll(NODE_FILE)].map((match) => ({
      file: match[1]!.replace(/^\.\//, ''),
      from: command.from,
    })),
  );
  return all.filter((each, i) => all.findIndex((other) => other.file === each.file) === i);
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

function domainOf(seen: Seen): string | null {
  const homepage = seen.pkg?.homepage;
  if (typeof homepage === 'string' && URL.canParse(homepage)) {
    const host = new URL(homepage).hostname;
    if (!host.endsWith('.github.io') && host !== 'github.com') return host;
  }
  const cname = seen.repo.files
    .filter((file) => /(?:^|\/)CNAME$/.test(file) && !ASIDE.test(file))
    .toSorted((a, b) => a.length - b.length)[0];
  const text = cname === undefined ? null : read(seen.repo.root, cname);
  return text?.trim().split('\n')[0] || null;
}

function pagesUnit(seen: Seen): Record<string, unknown> | null {
  for (const workflow of seen.workflows) {
    if (!workflow.jobs.some((steps) => steps.some((step) => usesOf(step, 'actions/deploy-pages')))) continue;
    for (const steps of workflow.jobs) {
      const at = steps.findIndex((step) => usesOf(step, 'actions/upload-pages-artifact'));
      if (at === -1) continue;
      const path = steps[at]!.with.path;
      const out = (typeof path === 'string' ? path : '_site').replace(/^\.\//, '').replace(/\/+$/, '');
      const build = steps
        .slice(0, at)
        .map((step) => step.run?.trim() ?? '')
        .findLast((run) => run !== '' && !INSTALL.test(run));
      if (build === undefined || build.includes('\n')) {
        seen.found.push({
          what: `GitHub Pages from ${out}`,
          from: workflow.file,
          becomes: null,
          note: 'Its build is not one command: write `units.docs.build` yourself.',
        });
        return null;
      }
      const domain = domainOf(seen);
      seen.found.push({
        what: `GitHub Pages, built by \`${build}\` into ${out}`,
        from: workflow.file,
        becomes: 'units.docs',
      });
      return { kind: 'pages', build, out, ...(domain === null ? {} : { domain }) };
    }
  }
  return null;
}

function shapeOf(name: string | undefined): string | null {
  if (name === undefined) return null;
  const shapes: readonly [RegExp, string][] = [
    [/^(v?)\d+\.x$/, '$1{major}.x'],
    [/^(v?)\d+\.\d+(\.x)?$/, '$1{major}.{minor}$2'],
    [/^(v?)\d+$/, '$1{major}'],
  ];
  const shape = shapes.find(([pattern]) => pattern.test(name));
  return shape === undefined ? null : name.replace(shape[0], shape[1]);
}

function linesOf(seen: Seen): Record<string, unknown> | null {
  const lines: Record<string, unknown> = {};
  if (seen.repo.main !== 'main') lines.main = seen.repo.main;
  const globbed = seen.workflows.flatMap((workflow) =>
    workflow.branches
      .filter((branch) => /^[^*]+\*$/.test(branch))
      .map((glob) => ({ glob, from: workflow.file })),
  );
  const first = globbed[0];
  if (first !== undefined) {
    const prefix = first.glob.slice(0, -1);
    const existing = seen.repo.remote
      .filter((branch) => branch.startsWith(prefix))
      .map((b) => b.slice(prefix.length));
    const shape = existing.map(shapeOf).find((each) => each !== null);
    lines.release = `${prefix}${shape ?? '{major}.x'}`;
    const files = [...new Set(globbed.filter((each) => each.glob === first.glob).map((each) => each.from))];
    seen.found.push({
      what: `Release lines on \`${first.glob}\``,
      from: files.join(', '),
      becomes: `lines.release: ${String(lines.release)}`,
      ...(shape === undefined
        ? { note: `No ${first.glob} branch exists yet, so lines are named ${String(lines.release)}.` }
        : {}),
    });
  }
  return Object.keys(lines).length === 0 ? null : lines;
}

function toolGates(seen: Seen): Record<string, Record<string, unknown>> {
  const gates: Record<string, Record<string, unknown>> = {};
  const bins = Object.keys(asRecord(seen.pkg?.bin));
  for (const tool of TOOLS) {
    const self = bins.includes(tool.name);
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
      ownFile === undefined ? execArgs(seen.repo.manager, tool.name, []).join(' ') : `node ${ownFile}`;
    const version = self ? String(seen.pkg?.version ?? '') : dependencyVersion(seen.pkg, tool.package);
    const args = atLeast(version, tool.gate) ? 'check --gate --since {base}' : 'check --json';
    gates[tool.name] = { at: ['pr'], run: `${runner} ${args}` };
    seen.found.push({
      what: `\`${tool.name} check\``,
      from: from.from,
      becomes: `gates.${tool.name}`,
      ...(args === 'check --json'
        ? { note: `${tool.name} ${tool.gate} and later print the gate answer with --gate.` }
        : {}),
    });
  }
  const compare = seen.commands
    .filter((command) => /\brehearse\s+compare\b/.test(command.run))
    .toSorted((a, b) => Number(/--base\b/.test(b.run)) - Number(/--base\b/.test(a.run)))[0];
  if (compare !== undefined) {
    const line = compare.run
      .replace(EXPRESSION, '\u0000')
      .split('\n')
      .find((each) => /\brehearse\s+compare\b/.test(each))!;
    const tail = /\brehearse\s+compare\b(.*)$/.exec(line)![1]!.split(/\s(?:&&|;|\|\|?)\s/)[0]!;
    const based = /--base(?:=|\s+)\S+/.test(tail)
      ? tail.replace(/--base(?:=|\s+)\S+/, '--base {base}')
      : ` --base {base}${tail}`;
    const left = based.includes('\u0000');
    const json = /\s--json\b/.test(based) ? '' : ' --json';
    seen.found.push({
      what: '`rehearse compare`',
      from: compare.from,
      becomes: left ? null : 'gates.rehearse',
      ...(left ? { note: 'It reads a GitHub expression besides its base: write the gate yourself.' } : {}),
    });
    if (!left)
      gates.rehearse = {
        at: ['pr'],
        run: `${execArgs(seen.repo.manager, 'rehearse', []).join(' ')} compare${based.trimEnd()}${json}`,
      };
  }
  return gates;
}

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
  for (const { file } of filesRun(seen)) {
    const text = read(seen.repo.root, file);
    if (text === null) continue;
    const hashes = [...new Set([...text.matchAll(HASH)].map((match) => match[1]!))];
    if (hashes.length > 0 && reserved.length === 0 && /name/i.test(text)) {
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
        const script = step.with['version-script'];
        if (usesOf(step, 'changesets/action') && typeof script === 'string')
          return { run: expanded(seen, script), from: `${workflow.file}, its version-script` };
      }
  const script = scriptsOf(seen.pkg)['release:version'];
  return script === undefined ? null : { run: script, from: 'package.json scripts.release:version' };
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

function leftAlone(seen: Seen): void {
  const kinds: readonly [RegExp, string, string][] = [
    [
      /\belectron-builder\b/,
      'electron-builder',
      'An `electron` unit needs its identities, targets and signing: see "Ship a desktop app".',
    ],
    [
      /\btauri-apps\/tauri-action\b|\btauri\s+build\b/,
      'A Tauri build',
      'A `tauri` unit needs its identities, targets and signing: see "Ship a desktop app".',
    ],
    [
      /\bdocker\s+(?:build|buildx)\b|\bdocker\/build-push-action\b|\bgcloud\s+builds\s+submit\b/,
      'A container image',
      'An `image` unit prints its image and digest: see "Ship servers and a database".',
    ],
    [
      /\bgcloud\s+run\s+deploy\b|\bdeploy-cloudrun\b/,
      'A Cloud Run deploy',
      'Rings and a `cloud-run` target take it over: see "Ship servers and a database".',
    ],
  ];
  const texts = seen.workflows.map((workflow) => ({
    file: workflow.file,
    text: workflow.jobs
      .flatMap((steps) => steps.map((step) => `${step.uses ?? ''} ${step.run ?? ''}`))
      .join('\n'),
  }));
  for (const [pattern, what, note] of kinds) {
    const where = texts.find((each) => pattern.test(each.text));
    if (where !== undefined) seen.found.push({ what, from: where.file, becomes: null, note });
  }
}

export function detect(repo: Repository): Detected {
  const found: Found[] = [];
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
