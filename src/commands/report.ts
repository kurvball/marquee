import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { problemsOf, validatorFor } from '../config/schema.ts';
import { type Context, onRecord } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import { isObject, type JsonObject, parseJson } from '../json.ts';
import type { Plan, Step } from '../plan.ts';
import { type Gated, MARKER, reportOf } from '../pieces/report.ts';
import { check, checkJson } from './check.ts';

export interface ReportOptions {
  readonly pr: number | null;
  readonly sha: string | null;
  readonly from: string | null;
  readonly base: string | null;
  readonly name: string;
}

function eventOf(ctx: Context): { pr: number | null; sha: string | null } {
  const path = ctx.env.GITHUB_EVENT_PATH;
  if (!path) return { pr: null, sha: null };
  const parsed = parseJson(readFileSync(path, 'utf8'));
  const pull =
    parsed.ok && isObject(parsed.value) && isObject(parsed.value.pull_request)
      ? parsed.value.pull_request
      : null;
  const head = pull !== null && isObject(pull.head) ? pull.head : null;
  return {
    pr: pull !== null && typeof pull.number === 'number' ? pull.number : null,
    sha: head !== null && typeof head.sha === 'string' ? head.sha : null,
  };
}

function gatesOf(ctx: Context, options: ReportOptions): { gates: Gated[]; from: string } {
  if (options.from !== null) {
    const file = resolve(ctx.config.root, options.from);
    const parsed = parseJson(readFileSync(file, 'utf8'));
    const validate = validatorFor('check');
    if (!parsed.ok || !validate(parsed.value)) {
      const why = parsed.ok ? problemsOf(validate.errors).join(' ') : "it isn't JSON";
      throw new MarqueeError('usage', `${options.from} isn't what marquee check --json prints: ${why}`);
    }
    return { gates: (parsed.value as { gates: Gated[] }).gates, from: options.from };
  }
  const base = options.base ?? `origin/${ctx.env.GITHUB_BASE_REF || ctx.config.lines.main}`;
  const checked = checkJson(check(ctx, { at: 'pr', base, only: null })) as unknown as { gates: Gated[] };
  return { gates: checked.gates, from: `marquee check --at pr --base ${base}` };
}

export function reportPlan(ctx: Context, options: ReportOptions): Plan {
  const event = eventOf(ctx);
  const pr = options.pr ?? event.pr;
  const sha = options.sha ?? event.sha ?? ctx.git.out(['rev-parse', 'HEAD']);
  const { gates, from } = gatesOf(ctx, options);
  const report = reportOf(gates, options.name);
  const says = [`Marquee reads ${ctx.record.where}.`, `The gates, from ${from}: ${report.title}.`];
  const steps: Step[] = [];
  if (pr !== null) {
    steps.push({
      piece: 'report',
      does: `Write the report on #${pr}, as one comment it updates in place`,
      call: onRecord(
        ctx,
        `gh api repos/${ctx.repository ?? '<repository>'}/issues/${pr}/comments`,
        `the report on #${pr}`,
      ),
      act: () => ctx.record.reportOn(pr, report.comment, MARKER),
    });
  } else {
    says.push('No pull request is named, so no comment is written: give one with --pr.');
  }
  steps.push({
    piece: 'report',
    does: `Record the check run ${options.name} on ${sha.slice(0, 12)}: ${report.ok ? 'success' : 'failure'}, with ${report.annotations.length} ${report.annotations.length === 1 ? 'annotation' : 'annotations'} on their lines`,
    call: onRecord(
      ctx,
      `gh api repos/${ctx.repository ?? '<repository>'}/check-runs`,
      `a check run ${options.name}`,
    ),
    act: () =>
      ctx.record.checkRun({
        name: options.name,
        sha,
        ok: report.ok,
        title: report.title,
        summary: report.comment,
        annotations: report.annotations.map((each) => ({ ...each }) as JsonObject),
      }),
  });
  return { command: 'report', says, facts: {}, refusals: [], steps };
}
