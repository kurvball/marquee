import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { DesktopUnit, Signing } from '../config/types.ts';
import { type Context, runCommand } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import type { Refusal, Step } from '../plan.ts';
import { fill } from '../shell.ts';
import { tailOf, type Work } from './units.ts';

export const assetPrefix = (unit: string, identity: string, target: string): string =>
  `${unit}-${identity}-${target}-`;

export const partsFolder = (ctx: Context, unit: string, identity: string, target: string): string =>
  join(ctx.config.root, '.marquee', 'parts', unit, identity, target);

export function secretsOf(ctx: Context): Record<string, string> {
  const json = ctx.env.MARQUEE_SECRETS;
  const parsed = json ? parseJson(json) : null;
  const fromJson = parsed?.ok && isObject(parsed.value) ? (parsed.value as Record<string, unknown>) : {};
  const found: Record<string, string> = {};
  for (const [name, value] of Object.entries(fromJson)) if (typeof value === 'string') found[name] = value;
  return found;
}

export const needsFor = (signing: Signing, target: string): string[] => [
  ...(signing.needs['*'] ?? []),
  ...(signing.needs[target.split('-')[0]!] ?? []),
];

export function missingSecrets(ctx: Context, signing: Signing, target: string): string[] {
  const secrets = secretsOf(ctx);
  return needsFor(signing, target).filter((name) => !(secrets[name] || ctx.env[name]));
}

export function custodyRefusals(
  ctx: Context,
  unit: DesktopUnit,
  targets: readonly string[],
  acting = false,
): Refusal[] {
  const signing = unit.sign;
  if (signing === null) return [];
  const refusals: Refusal[] = [];
  const custody = ctx.config.custody.find((each) => each.name === signing.custody);
  const here = ctx.env.MARQUEE_ENVIRONMENT ?? '';
  if (
    custody?.adapter === 'github-environment' &&
    targets.length > 0 &&
    ctx.env.GITHUB_ACTIONS === 'true' &&
    here !== custody.environment
  ) {
    refusals.push({
      gate: 'custody',
      says: `Signing ${unit.name} takes its secrets from the \`${custody.environment}\` environment, and this job runs in ${here ? `\`${here}\`` : 'none'}: give the job \`environment: ${custody.environment}\` and MARQUEE_ENVIRONMENT.`,
    });
  }
  if (custody?.adapter === 'secret-manager') {
    return acting && targets.length > 0
      ? [
          ...refusals,
          {
            gate: 'plan-mode',
            says: `Signing ${unit.name} reads its keys from Secret Manager, which Marquee only plans in this version: run it without --yes to read the plan.`,
          },
        ]
      : refusals;
  }
  for (const target of targets) {
    const missing = missingSecrets(ctx, signing, target);
    if (missing.length > 0) {
      refusals.push({
        gate: 'custody',
        says: `${signing.custody} holds no ${missing.join(', ')}, which signing ${unit.name} on ${target} needs.`,
      });
    }
  }
  return refusals;
}

const BUILDER_NOTES: readonly string[] = ['builder-debug.yml', 'builder-effective-config.yaml'];

function filesOf(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isFile() && !BUILDER_NOTES.includes(name) ? [path] : [];
  });
}

const ASSET = /^[A-Za-z0-9_+@-][A-Za-z0-9._+@-]*$/;

export const renamedByGitHub = (names: readonly string[]): string[] =>
  names.filter((name) => !ASSET.test(name) || name.includes('..') || name.endsWith('.'));

function keepable(files: readonly string[], folder: string): void {
  const renamed = renamedByGitHub(files.map((file) => file.slice(folder.length + 1)));
  if (renamed.length > 0)
    throw new Error(
      `GitHub renames a Release asset named ${renamed.map((name) => JSON.stringify(name)).join(', ')}, so the feed would name a file the Release doesn't hold: name each file with letters, digits, dashes, underscores, plus and at signs, and single dots between them, such as with electron-builder's artifactName \`\${productName}-Setup-\${version}.\${ext}\` when the product's name has no space.`,
    );
}

function signStep(
  ctx: Context,
  unit: DesktopUnit,
  signing: Signing,
  identity: string,
  target: string,
  out: string,
): Step {
  const command = fill(signing.run, { identity, target, out });
  const needs = needsFor(signing, target);
  const custody = ctx.config.custody.find((each) => each.name === signing.custody);
  return {
    piece: 'desktop',
    does: `Sign ${unit.name} for ${identity} on ${target}, with the secrets in ${signing.custody}`,
    shell: command,
    ...(custody?.adapter === 'secret-manager'
      ? {
          note: `Reads ${needs.join(', ') || 'no secret'} from Secret Manager in ${custody.project}, with the job's own identity. Secret Manager is plan mode in this version: --yes refuses it.`,
        }
      : {}),
    act: () => {
      if (custody?.adapter === 'secret-manager')
        throw new Error('Secret Manager custody is plan mode in this version: --yes refuses it.');
      const secrets = secretsOf(ctx);
      const env = Object.fromEntries(needs.map((name) => [name, secrets[name] ?? ctx.env[name] ?? '']));
      const ran = runCommand(ctx, command, env);
      if (ran.status !== 0) throw new Error(`${command} failed: ${tailOf(ran)}`);
      return `Signed with ${needs.length} ${needs.length === 1 ? 'secret' : 'secrets'}, none printed.`;
    },
  };
}

export const builtHere = (ctx: Context, unit: DesktopUnit): string[] =>
  unit.targets.filter((target) =>
    unit.identities.some((identity) => filesOf(partsFolder(ctx, unit.name, identity, target)).length === 0),
  );

export function partsRefusals(ctx: Context, unit: DesktopUnit): Refusal[] {
  const head = ctx.git.out(['rev-parse', 'HEAD']);
  return unit.identities.flatMap((identity) =>
    unit.targets.flatMap((target) => {
      const parts = partsFolder(ctx, unit.name, identity, target);
      if (filesOf(parts).length === 0) return [];
      const stamp = existsSync(`${parts}.json`) ? parseJson(readFileSync(`${parts}.json`, 'utf8')) : null;
      const commit = stamp?.ok && isObject(stamp.value) ? String(stamp.value.commit) : null;
      if (commit === head) return [];
      return [
        {
          gate: 'build',
          says: `${unit.name}'s ${identity} ${target} files were built at ${commit === null ? "a commit marquee build didn't record" : commit.slice(0, 12)}, not at ${head.slice(0, 12)}: build them again here.`,
        },
      ];
    }),
  );
}

export function desktopSteps(ctx: Context, unit: DesktopUnit, work: Work): Step[] {
  const steps: Step[] = [];
  for (const identity of unit.identities) {
    for (const target of unit.targets) {
      const values = { identity, target };
      const out = join(ctx.config.root, fill(unit.out, values));
      const parts = partsFolder(ctx, unit.name, identity, target);
      const fromParts = filesOf(parts).length > 0;
      const prefix = assetPrefix(unit.name, identity, target);
      if (!fromParts) {
        const command = fill(unit.build, values);
        steps.push({
          piece: 'desktop',
          does: `Build ${unit.name} for ${identity} on ${target}, once, at ${work.tag}`,
          shell: command,
          act: () => {
            const ran = runCommand(ctx, command);
            if (ran.status !== 0) throw new Error(`${command} failed: ${tailOf(ran)}`);
            keepable(filesOf(out), out);
            return `${filesOf(out).length} files in ${fill(unit.out, values)}.`;
          },
        });
        if (unit.sign) steps.push(signStep(ctx, unit, unit.sign, identity, target, out));
      }
      steps.push({
        piece: 'desktop',
        does: `Keep ${unit.name}'s ${identity} ${target} files for the Release, named ${prefix}<file>`,
        call: fromParts
          ? `${parts.slice(ctx.config.root.length + 1)}/, built on a runner by marquee build`
          : `${fill(unit.out, values)}/`,
        act: () => {
          const source = fromParts ? parts : out;
          const files = filesOf(source);
          if (files.length === 0) throw new Error(`${source} holds no files for ${identity} on ${target}.`);
          keepable(files, source);
          mkdirSync(work.out, { recursive: true });
          const kept = files.map((file) => {
            const named = join(work.out, `${prefix}${file.slice(source.length + 1)}`);
            copyFileSync(file, named);
            return named;
          });
          const found = work.built.find((each) => each.unit === unit.name);
          if (found) found.files.push(...kept);
          else work.built.push({ unit: unit.name, kind: unit.kind, files: kept });
          return `${kept.length} files.`;
        },
      });
    }
  }
  return steps;
}

export function buildPlan(ctx: Context, unit: DesktopUnit, identity: string, target: string): Step[] {
  const values = { identity, target };
  const out = join(ctx.config.root, fill(unit.out, values));
  const parts = partsFolder(ctx, unit.name, identity, target);
  const command = fill(unit.build, values);
  const steps: Step[] = [
    {
      piece: 'desktop',
      does: `Build ${unit.name} for ${identity} on ${target}`,
      shell: command,
      act: () => {
        const ran = runCommand(ctx, command);
        if (ran.status !== 0) throw new Error(`${command} failed: ${tailOf(ran)}`);
        keepable(filesOf(out), out);
        return undefined;
      },
    },
  ];
  if (unit.sign) steps.push(signStep(ctx, unit, unit.sign, identity, target, out));
  steps.push({
    piece: 'desktop',
    does: `Keep the files as this target's part of the release, in ${parts.slice(ctx.config.root.length + 1)}/`,
    call: `${fill(unit.out, values)}/ → ${parts.slice(ctx.config.root.length + 1)}/`,
    act: () => {
      mkdirSync(parts, { recursive: true });
      const files = filesOf(out);
      if (files.length === 0) throw new Error(`${fill(unit.out, values)} holds no files after the build.`);
      keepable(files, out);
      for (const file of files) copyFileSync(file, join(parts, file.slice(out.length + 1)));
      writeFileSync(
        `${parts}.json`,
        `${JSON.stringify({ v: 1, commit: ctx.git.out(['rev-parse', 'HEAD']) })}\n`,
      );
      return `${files.length} files, built at ${ctx.git.out(['rev-parse', '--short=12', 'HEAD'])}.`;
    },
  });
  return steps;
}
