import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { isObject } from '../json.ts';
import type { Manager } from '../pm.ts';
import { quote } from '../shell.ts';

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

export interface Step {
  readonly run: string | null;
  readonly uses: string | null;
  readonly with: Readonly<Record<string, unknown>>;
  readonly dir: string | null;
}

export interface Workflow {
  readonly file: string;
  readonly branches: readonly string[];
  readonly jobs: readonly (readonly Step[])[];
}

export interface Command {
  readonly run: string;
  readonly from: string;
}

export interface Seen {
  readonly repo: Repository;
  readonly pkg: Record<string, unknown> | null;
  readonly workflows: readonly Workflow[];
  readonly commands: readonly Command[];
  readonly found: Found[];
}

export const ASIDE = /(?:^|\/)(?:node_modules|test|tests|fixtures|__fixtures__|\.changeset)\//;
export const EXPRESSION = /\$\{\{.*?\}\}/g;
const INSTALL = /^(?:(?:pnpm|npm|yarn)\s+(?:install|ci)\b|corepack\b)/;
const FILE_OP = /^(?:touch|cp|mv|mkdir|echo|rm|ls|cat|printf)\b/;
const DOMAIN = /^[a-z0-9.-]+$/;
const CODE_HOSTS = /(?:^|\.)(?:npmjs\.com|npmjs\.org|github\.com|github\.io|gitlab\.com|bitbucket\.org)$/;
const LINE_NAMES = /(?:^|\/)(?:release|releases|maintenance|stable|support)[/-]$/i;

export const asRecord = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});
const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : [];
export const usesOf = (step: Step, action: string): boolean => step.uses?.split('@')[0] === action;

export function read(root: string, file: string): string | null {
  const path = join(root, file);
  return existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : null;
}

export function workflowsOf(repo: Repository, found: Found[]): Workflow[] {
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
      const defaultOf = (holder: unknown): unknown =>
        asRecord(asRecord(asRecord(holder).defaults).run)['working-directory'];
      const jobs = Object.values(asRecord(parsed.jobs)).map((job) => {
        const steps = asRecord(job).steps;
        return (Array.isArray(steps) ? steps : []).map((step): Step => {
          const each = asRecord(step);
          const dir = each['working-directory'] ?? defaultOf(job) ?? defaultOf(parsed);
          return {
            run: typeof each.run === 'string' ? each.run : null,
            uses: typeof each.uses === 'string' ? each.uses : null,
            with: asRecord(each.with),
            dir: typeof dir === 'string' && dir !== '' && dir !== '.' ? dir : null,
          };
        });
      });
      return [{ file, branches: listOf(push.branches), jobs }];
    });
}

function domainOf(seen: Seen): { domain: string | null; note?: string } {
  const cname = seen.repo.files
    .filter((file) => /(?:^|\/)CNAME$/.test(file) && !ASIDE.test(file))
    .toSorted((a, b) => a.length - b.length)[0];
  const named = cname === undefined ? null : read(seen.repo.root, cname);
  const fromFile = named
    ?.split(/\r?\n/)
    .map((line) => line.trim().toLowerCase())
    .find((line) => line !== '');
  if (fromFile !== undefined)
    return DOMAIN.test(fromFile)
      ? { domain: fromFile }
      : {
          domain: null,
          note: `${cname!} names \`${fromFile}\`, which isn't a domain: set \`domain\` yourself.`,
        };
  const homepage = seen.pkg?.homepage;
  if (typeof homepage !== 'string' || !URL.canParse(homepage)) return { domain: null };
  const host = new URL(homepage).hostname.toLowerCase();
  if (CODE_HOSTS.test(host) || !DOMAIN.test(host)) return { domain: null };
  return {
    domain: host,
    note: `Its domain is package.json's homepage: check that Pages serves the site there.`,
  };
}

export function pagesUnit(seen: Seen): Record<string, unknown> | null {
  for (const workflow of seen.workflows) {
    if (!workflow.jobs.some((steps) => steps.some((step) => usesOf(step, 'actions/deploy-pages')))) continue;
    for (const steps of workflow.jobs) {
      const at = steps.findIndex((step) => usesOf(step, 'actions/upload-pages-artifact'));
      if (at === -1) continue;
      const path = steps[at]!.with.path;
      const trimmed = (typeof path === 'string' ? path : '_site').replace(/^\.\//, '').replace(/\/+$/, '');
      const out = trimmed === '' || trimmed === '.' ? '.' : trimmed;
      const step = steps.slice(0, at).findLast((each) => {
        const run = each.run?.trim() ?? '';
        return run !== '' && !INSTALL.test(run) && !FILE_OP.test(run);
      });
      const run = step?.run?.trim();
      const why =
        run === undefined || run.includes('\n')
          ? 'Its build is not one command: write `units.docs.build` yourself.'
          : [run, out, step!.dir ?? ''].some((each) => /\$\{\{/.test(each))
            ? 'Its build reads a GitHub expression: write `units.docs.build` yourself.'
            : null;
      if (why !== null) {
        seen.found.push({ what: `GitHub Pages from ${out}`, from: workflow.file, becomes: null, note: why });
        return null;
      }
      const build = step!.dir === null ? run! : `cd ${quote(step!.dir)} && ${run!}`;
      const { domain, note } = domainOf(seen);
      seen.found.push({
        what: `GitHub Pages, built by \`${build}\` into ${out}`,
        from: workflow.file,
        becomes: 'units.docs',
        ...(note === undefined ? {} : { note }),
      });
      return { kind: 'pages', build, out, ...(domain === null ? {} : { domain }) };
    }
  }
  return null;
}

function shapeOf(name: string, named: boolean): string | null {
  const shapes: readonly [RegExp, string][] = [
    [/^(v?)\d+\.x$/, '$1{major}.x'],
    [/^(v?)\d+\.\d+(\.x)?$/, '$1{major}.{minor}$2'],
    ...(named ? [[/^(v?)\d+$/, '$1{major}'] satisfies [RegExp, string]] : []),
  ];
  const shape = shapes.find(([pattern]) => pattern.test(name));
  return shape === undefined ? null : name.replace(shape[0], shape[1]);
}

export function linesOf(seen: Seen): Record<string, unknown> | null {
  const lines: Record<string, unknown> = {};
  if (seen.repo.main !== 'main') lines.main = seen.repo.main;
  const globs = new Map<string, string[]>();
  for (const workflow of seen.workflows)
    for (const branch of workflow.branches)
      if (/^[^*]+\*\*?$/.test(branch)) globs.set(branch, [...(globs.get(branch) ?? []), workflow.file]);
  let taken = false;
  for (const [glob, files] of globs) {
    const prefix = glob.replace(/\*+$/, '');
    const shape = seen.repo.remote
      .filter((branch) => branch.startsWith(prefix))
      .map((branch) => shapeOf(branch.slice(prefix.length), LINE_NAMES.test(prefix)))
      .find((each) => each !== null);
    const from = [...new Set(files)].join(', ');
    if (taken || (shape === undefined && !LINE_NAMES.test(prefix))) {
      seen.found.push({
        what: `Pushes to \`${glob}\``,
        from,
        becomes: null,
        note: 'init takes a glob as release lines when its branches are named by version or it reads release/: set `lines.release` yourself if these are lines.',
      });
      continue;
    }
    taken = true;
    lines.release = `${prefix}${shape ?? '{major}.x'}`;
    seen.found.push({
      what: `Release lines on \`${glob}\``,
      from,
      becomes: `lines.release: ${String(lines.release)}`,
      ...(shape === undefined
        ? { note: `No ${glob} branch exists yet, so lines are named ${String(lines.release)}.` }
        : {}),
    });
  }
  return Object.keys(lines).length === 0 ? null : lines;
}

export function leftAlone(seen: Seen): void {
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
