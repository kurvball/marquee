import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tarballOf } from '../commands/plan.ts';
import type { FilesUnit, NpmUnit, PagesUnit, Unit } from '../config/types.ts';
import { type Context, runCommand, withheld } from '../context.ts';
import { sha256 } from '../json.ts';
import type { Step } from '../plan.ts';
import { managerOf } from '../pm.ts';
import { quote, shown } from '../shell.ts';
import { versionOfTag } from '../semver.ts';

export interface Artifact {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

export interface Built {
  readonly unit: string;
  readonly kind: string;
  readonly files: string[];
}

export interface Kept {
  readonly unit: string;
  readonly kind: string;
  readonly from: string;
}

export interface Work {
  readonly out: string;
  readonly tag: string;
  readonly built: Built[];
  readonly kept: Kept[];
  readonly gates: { gate: string; ok: boolean; asset: string | null }[];
}

export const workFolder = (ctx: Context, tag: string): string =>
  join(ctx.config.root, '.marquee', 'out', tag);

export const tailOf = (ran: { stdout: string; stderr: string }): string =>
  (ran.stderr.trim() || ran.stdout.trim()).split('\n').slice(-8).join('\n');

export function artifactOf(file: string): Artifact {
  return { name: basename(file), size: statSync(file).size, sha256: sha256(readFileSync(file)) };
}

function must(ctx: Context, argv: readonly string[], cwd: string, env?: Record<string, string>): void {
  const ran = ctx.run(argv[0]!, argv.slice(1), { cwd, env: { ...withheld(), ...env } });
  if (ran.status !== 0) throw new Error(`${shown(argv)} failed: ${`${ran.stderr}${ran.stdout}`.trim()}`);
}

const ensure = (folder: string): string => {
  mkdirSync(folder, { recursive: true });
  return folder;
};

function npmSteps(ctx: Context, unit: NpmUnit, work: Work): Step[] {
  const manager = managerOf(ctx.config);
  const dir = join(ctx.config.root, unit.dir);
  const argv =
    manager === 'pnpm'
      ? ['pnpm', '-C', dir, 'pack', '--pack-destination', work.out]
      : ['npm', 'pack', dir, '--pack-destination', work.out];
  const tarball = tarballOf(ctx, unit, work.tag);
  return [
    {
      piece: 'record',
      does: `Pack ${unit.name} at ${work.tag}: ${tarball}`,
      run: argv,
      act: () => {
        must(ctx, argv, ensure(work.out));
        const file = join(work.out, tarball);
        if (!existsSync(file)) throw new Error(`${argv[0]} pack wrote no ${tarball}.`);
        work.built.push({ unit: unit.name, kind: unit.kind, files: [file] });
        return artifactOf(file).sha256;
      },
    },
  ];
}

function pagesBuild(ctx: Context, unit: PagesUnit, work: Work, base: string, archive: string): Step {
  const site = unit.domain ? `https://${unit.domain}` : '';
  const env = { DOCS_SITE: site, DOCS_BASE: base };
  const tar = ['tar', '-czf', join(work.out, archive), '-C', join(ctx.config.root, unit.out), '.'];
  return {
    piece: 'docs',
    does: `Build ${unit.name} at ${work.tag} for ${base === '' ? '/' : `${base}/`}, as ${archive}`,
    shell: `DOCS_SITE=${quote(site)} DOCS_BASE=${quote(base)} ${unit.build} && ${shown(tar)}`,
    act: () => {
      ensure(work.out);
      const ran = runCommand(ctx, unit.build, env);
      if (ran.status !== 0) throw new Error(`${unit.build} failed: ${tailOf(ran)}`);
      must(ctx, tar, ctx.config.root);
      const file = join(work.out, archive);
      const found = work.built.find((each) => each.unit === unit.name);
      if (found) found.files.push(file);
      else work.built.push({ unit: unit.name, kind: unit.kind, files: [file] });
      return `${archive}: ${artifactOf(file).size} bytes`;
    },
  };
}

function pagesSteps(ctx: Context, unit: PagesUnit, work: Work): Step[] {
  const major = versionOfTag(ctx.config.tag, work.tag)?.major ?? 0;
  const steps = [pagesBuild(ctx, unit, work, '', 'docs-site.tar.gz')];
  if (unit.frozen) steps.push(pagesBuild(ctx, unit, work, `/v${major}`, `docs-site-v${major}.tar.gz`));
  return steps;
}

function filesSteps(ctx: Context, unit: FilesUnit, work: Work): Step[] {
  const source = join(ctx.config.root, unit.out);
  const archive = `${unit.name}.tar.gz`;
  return [
    {
      piece: 'record',
      does: `Build ${unit.name} at ${work.tag}`,
      shell: `${unit.build === null ? '' : `${unit.build} && `}(${unit.out} as ${archive}, or the file itself)`,
      act: () => {
        ensure(work.out);
        if (unit.build !== null) {
          const ran = runCommand(ctx, unit.build);
          if (ran.status !== 0) throw new Error(`${unit.build} failed: ${tailOf(ran)}`);
        }
        if (!existsSync(source)) throw new Error(`${unit.out} isn't there after the build.`);
        let file = join(work.out, basename(source));
        if (statSync(source).isDirectory()) {
          file = join(work.out, archive);
          must(ctx, ['tar', '-czf', file, '-C', source, '.'], ctx.config.root);
        } else {
          copyFileSync(source, file);
        }
        work.built.push({ unit: unit.name, kind: unit.kind, files: [file] });
        return basename(file);
      },
    },
  ];
}

export function unchangedSince(ctx: Context, unit: Unit, previous: string | null): boolean {
  if (previous === null || unit.paths.length === 0 || !ctx.git.exists(previous)) return false;
  return ctx.git.ok(['diff', '--quiet', previous, 'HEAD', '--', ...unit.paths]);
}

export function unitSteps(
  ctx: Context,
  unit: Unit,
  work: Work,
  previous: string | null,
  keptFrom: string | null,
): Step[] {
  if (keptFrom !== null && unchangedSince(ctx, unit, previous)) {
    const from = keptFrom;
    return [
      {
        piece: 'record',
        does: `Keep ${unit.name} from ${from}: none of its paths changed since ${previous}`,
        call: `git diff --quiet ${previous} HEAD -- ${unit.paths.join(' ')}`,
        act: () => {
          work.kept.push({ unit: unit.name, kind: unit.kind, from });
          return undefined;
        },
      },
    ];
  }
  if (unit.kind === 'npm') return npmSteps(ctx, unit, work);
  if (unit.kind === 'pages') return pagesSteps(ctx, unit, work);
  if (unit.kind === 'files') return filesSteps(ctx, unit, work);
  return [];
}

export const RELEASED_KINDS: readonly string[] = ['npm', 'pages', 'files'];

export const filesIn = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => !name.startsWith('.'))
        .map((name) => join(folder, name))
    : [];
