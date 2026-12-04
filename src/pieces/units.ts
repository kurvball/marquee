import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { tarballOf } from './npm.ts';
import type { FilesUnit, ImageUnit, NpmUnit, PagesUnit, StoreUnit, Unit } from '../config/types.ts';
import { type Context, runCommand, withheld } from '../context.ts';
import { isObject, parseJson, sha256 } from '../json.ts';
import type { Step } from '../plan.ts';
import { managerOf } from '../pm.ts';
import { fill, quote, shown } from '../shell.ts';
import { versionOfTag } from '../semver.ts';
import { desktopSteps } from './desktop.ts';
import { type Migration, migrationsOf } from './migrations.ts';

export interface Artifact {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

export interface Built {
  readonly unit: string;
  readonly kind: string;
  readonly files: string[];
  readonly images?: { name: string; digest: string }[];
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
  readonly migrations: Migration[];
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
  if (unit.kind === 'electron' || unit.kind === 'tauri') return desktopSteps(ctx, unit, work);
  if (unit.kind === 'migrations') {
    const checks = [
      ...(unit.orderCheck === null
        ? []
        : [{ command: unit.orderCheck, does: 'Apply the migrations in both orders, as the check says' }]),
      ...(unit.previousCheck === null || previous === null
        ? []
        : [
            {
              command: fill(unit.previousCheck, { previous, head: work.tag }),
              does: `Run ${previous}'s checks against this release's schema`,
            },
          ]),
    ];
    return [
      ...checks.map((check): Step => ({
        piece: 'migrations',
        does: check.does,
        shell: check.command,
        act: () => {
          const ran = runCommand(ctx, check.command);
          if (ran.status !== 0) throw new Error(`${check.command} failed: ${tailOf(ran)}`);
          return undefined;
        },
      })),
      {
        piece: 'migrations',
        does: `Read ${unit.name}'s migrations by name, with their checksums and kinds`,
        call:
          unit.dir !== null
            ? `${unit.dir}/**/*.sql`
            : `${unit.manifest!.file}: ${unit.manifest!.list}[].${unit.manifest!.name}`,
        act: () => {
          const found = migrationsOf(ctx, unit);
          work.migrations.push(...found);
          return `${found.length} ${found.length === 1 ? 'migration' : 'migrations'}.`;
        },
      },
    ];
  }
  if (unit.kind === 'store') return storeSteps(ctx, unit, work, previous);
  if (unit.kind === 'image') return imageSteps(ctx, unit, work);
  return [];
}

function storeSteps(ctx: Context, unit: StoreUnit, work: Work, previous: string | null): Step[] {
  const sample = join(ctx.config.root, unit.sample);
  const asset = `${unit.name}-sample${extname(unit.sample)}`;
  return [
    {
      piece: 'migrations',
      does: previous
        ? `Open ${previous}'s sample ${unit.name} with this build, and this release's with ${previous}'s, as the check says`
        : `Keep this release's sample ${unit.name}; there is no release before it to open it with`,
      shell: fill(unit.check, { previous: `<${previous ?? 'none'}'s ${asset}>`, current: unit.sample }),
      act: () => {
        if (!existsSync(sample))
          throw new Error(`${unit.sample} isn't there: each release keeps a sample ${unit.name}.`);
        mkdirSync(work.out, { recursive: true });
        const kept = join(work.out, asset);
        copyFileSync(sample, kept);
        const found = work.built.find((each) => each.unit === unit.name);
        if (found) found.files.push(kept);
        else work.built.push({ unit: unit.name, kind: unit.kind, files: [kept] });
        if (previous === null) return 'Kept as the first sample.';
        const before = ctx.record.download(previous, asset, join(work.out, 'previous'));
        if (before === null) return `${previous} keeps no ${asset}: nothing to open.`;
        const ran = runCommand(ctx, fill(unit.check, { previous: before, current: sample }));
        if (ran.status !== 0) throw new Error(`${unit.name} doesn't open both ways: ${tailOf(ran)}`);
        return `${previous}'s sample and this one open both ways.`;
      },
    },
  ];
}

const IMAGE = /^[a-z0-9][a-z0-9._/:-]*$/;

function imageSteps(ctx: Context, unit: ImageUnit, work: Work): Step[] {
  const version = work.tag.replace(/^[^\d]*/, '');
  const command = fill(unit.build, { tag: work.tag, version });
  return [
    {
      piece: 'image',
      does: `Build and push ${unit.name}'s image, once, at ${work.tag}, and read back its digest`,
      shell: command,
      act: () => {
        const ran = runCommand(ctx, command);
        if (ran.status !== 0) throw new Error(`${command} failed: ${tailOf(ran)}`);
        const whole = parseJson(ran.stdout);
        const parsed = whole.ok ? whole : parseJson(ran.stdout.trim().split('\n').at(-1) ?? '');
        const value = parsed.ok && isObject(parsed.value) ? parsed.value : {};
        const name = typeof value.image === 'string' ? value.image : '';
        const digest = typeof value.digest === 'string' ? value.digest : '';
        if (!IMAGE.test(name) || !/^sha256:[0-9a-f]{64}$/.test(digest))
          throw new Error(
            `${command} printed no {"image": "<name>", "digest": "sha256:<hex>"} on stdout, so the release can't name what it built.`,
          );
        work.built.push({ unit: unit.name, kind: unit.kind, files: [], images: [{ name, digest }] });
        return `${name}@${digest.slice(0, 19)}…`;
      },
    },
  ];
}

export const filesIn = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => !name.startsWith('.'))
        .map((name) => join(folder, name))
    : [];
