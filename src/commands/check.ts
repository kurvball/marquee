import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Moment } from '../config/types.ts';
import type { Context } from '../context.ts';
import { versionNow } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import type { JsonObject } from '../json.ts';
import { execArgs, managerOf } from '../pm.ts';
import { gatesAt, runGate, shortened, type Verdict } from '../pieces/gates.ts';
import { waitingChangesets } from '../pieces/changesets.ts';
import { guard } from '../pieces/names.ts';
import { productionOf } from '../rings.ts';
import { packageName } from '../context.ts';

export interface CheckOptions {
  readonly at: Moment;
  readonly base: string;
  readonly only: readonly string[] | null;
}

export interface Checked {
  readonly at: Moment;
  readonly base: string;
  readonly verdicts: readonly Verdict[];
}

export const BUILT_IN_AT: Readonly<Record<string, readonly Moment[]>> = {
  names: ['pr'],
  changeset: ['pr'],
  forbid: ['pr'],
};

export function reservedOf(ctx: {
  readonly config: Context['config'];
  readonly env: Context['env'];
}): Set<string> {
  const extra = (ctx.env.MARQUEE_NAMES_EXTRA ?? '').split(',').filter((hash) => /^[0-9a-f]{64}$/.test(hash));
  return new Set([...ctx.config.names, ...extra]);
}

export const topOf = (ctx: Context): string => ctx.git.out(['rev-parse', '--show-toplevel']);

function namesVerdict(ctx: Context, base: string): Omit<Verdict, 'summary'> {
  const options = {
    root: topOf(ctx),
    reserved: reservedOf(ctx),
    eventPath: ctx.env.GITHUB_EVENT_PATH,
  };
  const files = guard([], options);
  const more = options.eventPath
    ? guard(['--event'], options)
    : guard(['--commits', `${base}..HEAD`], options);
  const failed = [files, more].find((said) => said.code !== 0);
  if (failed) return { gate: 'names', ok: false, says: failed.err.trim() };
  return { gate: 'names', ok: true, says: `${files.out.trim()} ${more.out.trim()}` };
}

function changedSince(ctx: Context, base: string): string[] {
  return ctx.git.lines(['diff', '--name-only', '--diff-filter=AMR', `${base}...HEAD`]);
}

function changesetVerdict(ctx: Context, base: string): Omit<Verdict, 'summary'> {
  const branch = ctx.env.GITHUB_HEAD_REF || ctx.git.currentBranch() || '';
  if (branch.startsWith('changeset-release/'))
    return { gate: 'changeset', ok: true, says: 'A Version Packages branch needs no changeset.' };
  if (ctx.env.GITHUB_ACTOR === 'dependabot[bot]')
    return { gate: 'changeset', ok: true, says: "Dependabot's pull requests need no changeset." };
  const argv = execArgs(managerOf(ctx.config), 'changeset', ['status', `--since=${base}`]);
  const ran = ctx.run(argv[0]!, argv.slice(1), { cwd: ctx.config.root });
  if (ran.status !== 0) {
    const said = `${ran.stdout}${ran.stderr}`.trim().split('\n').filter(Boolean).at(-1) ?? '';
    return {
      gate: 'changeset',
      ok: false,
      says: `No changeset since ${base}: add one (\`changeset add\`), or an empty one when no user would notice. ${said}`.trim(),
      command: argv.join(' '),
      exit: ran.status,
    };
  }
  const upgrade = ctx.config.docs.upgrade;
  if (upgrade === null) return { gate: 'changeset', ok: true, says: `A changeset since ${base}.` };
  const changed = new Set(changedSince(ctx, base));
  const name = packageName(ctx);
  const majors = waitingChangesets(ctx.config.root).filter(
    (each) => changed.has(each.file) && each.bumps[name] === 'major',
  );
  if (majors.length === 0)
    return { gate: 'changeset', ok: true, says: `A changeset since ${base}, and none is major.` };
  const guide = upgrade.replaceAll('{major}', String(versionNow(ctx.config).major + 1));
  if (changed.has(guide))
    return { gate: 'changeset', ok: true, says: `A major changeset, with its upgrade guide ${guide}.` };
  return {
    gate: 'changeset',
    ok: false,
    says: `${majors.map((each) => each.file).join(', ')} ${majors.length === 1 ? 'is a major change' : 'are major changes'}, and ${guide} isn't changed. Add the major's upgrade guide: what changed, its pull request, and what to do.`,
  };
}

function forbidVerdict(ctx: Context): Omit<Verdict, 'summary'> {
  const found = ctx.config.forbid.flatMap((rule) => {
    const file = join(ctx.config.root, rule.path);
    if (!existsSync(file)) return [];
    if (rule.matches === null) return [`${rule.path} exists. ${rule.why}`];
    return new RegExp(rule.matches, 'i').test(readFileSync(file, 'utf8'))
      ? [`${rule.path} holds /${rule.matches}/. ${rule.why}`]
      : [];
  });
  return found.length === 0
    ? { gate: 'forbid', ok: true, says: `None of the ${ctx.config.forbid.length} forbidden paths is there.` }
    : { gate: 'forbid', ok: false, says: found.join(' ') };
}

export function valuesFor(
  ctx: Context,
  base: string,
  needs: (name: string) => boolean,
): Record<string, string> {
  const values: Record<string, string> = { base, head: 'HEAD', target: base.replace(/^origin\//, '') };
  if (needs('production')) values.production = productionOf(ctx).tag ?? '';
  return values;
}

const answered = (verdict: Omit<Verdict, 'summary'>): Verdict => ({
  ...verdict,
  summary: shortened(verdict.says),
});

export function check(ctx: Context, options: CheckOptions): Checked {
  const wanted = (gate: string): boolean => options.only === null || options.only.includes(gate);
  const known = new Set([...Object.keys(BUILT_IN_AT), ...ctx.config.gates.map((gate) => gate.name)]);
  for (const name of options.only ?? []) {
    if (!known.has(name))
      throw new MarqueeError(
        'usage',
        `--only names \`${name}\`, which is neither a built-in gate nor in \`gates\`.`,
      );
  }
  const verdicts: Verdict[] = [];
  if (options.at === 'pr') {
    if (wanted('names') && ctx.config.names.length > 0)
      verdicts.push(answered(namesVerdict(ctx, options.base)));
    if (wanted('changeset') && existsSync(join(ctx.config.root, '.changeset')))
      verdicts.push(answered(changesetVerdict(ctx, options.base)));
    if (wanted('forbid') && ctx.config.forbid.length > 0) verdicts.push(answered(forbidVerdict(ctx)));
  }
  const gates = gatesAt(ctx, options.at).filter((gate) => wanted(gate.name));
  const needs = (name: string): boolean => gates.some((gate) => gate.run.includes(`{${name}}`));
  const values = valuesFor(ctx, options.base, needs);
  for (const gate of gates) verdicts.push(runGate(ctx, gate, values));
  return { at: options.at, base: options.base, verdicts };
}

export const checkOk = (checked: Checked): boolean => checked.verdicts.every((verdict) => verdict.ok);

export function checkText(checked: Checked): string {
  if (checked.verdicts.length === 0) return `No gate runs at ${checked.at} here.\n`;
  const width = Math.max(...checked.verdicts.map((verdict) => verdict.gate.length));
  const indent = `\n${' '.repeat(width + 8)}`;
  const lines = checked.verdicts.map((verdict) => {
    const said =
      verdict.summary === shortened(verdict.says) ? verdict.says : `${verdict.summary}\n${verdict.says}`;
    return `${verdict.ok ? 'pass' : 'FAIL'}  ${verdict.gate.padEnd(width)}  ${said.replaceAll('\n', indent)}`;
  });
  const failed = checked.verdicts.filter((verdict) => !verdict.ok).length;
  lines.push(
    '',
    failed === 0
      ? `Every gate at ${checked.at} passed.`
      : `${failed} of ${checked.verdicts.length} gates failed.`,
  );
  return `${lines.join('\n')}\n`;
}

export const checkJson = (checked: Checked): JsonObject => ({
  v: 1,
  ok: checkOk(checked),
  at: checked.at,
  base: checked.base,
  gates: checked.verdicts.map(
    ({ gate, ok, says, summary, details, annotations, links, tool, command, exit, json }) =>
      JSON.parse(
        JSON.stringify({ gate, ok, says, summary, details, annotations, links, tool, command, exit, json }),
      ) as JsonObject,
  ),
});
