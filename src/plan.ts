import { MarqueeError } from './errors.ts';
import type { JsonObject } from './json.ts';
import { shown } from './shell.ts';

export interface Step {
  readonly piece: string;
  readonly does: string;
  readonly run?: readonly string[];
  readonly shell?: string;
  readonly call?: string;
  readonly note?: string;
  readonly skip?: string;
  readonly act?: () => string | undefined;
}

export interface Refusal {
  readonly gate: string;
  readonly says: string;
}

export interface Plan {
  readonly command: string;
  readonly says: readonly string[];
  readonly facts: JsonObject;
  readonly refusals: readonly Refusal[];
  readonly steps: readonly Step[];
}

export type Outcome = 'planned' | 'done' | 'refused' | 'failed' | 'nothing';

export interface StepReport {
  readonly n: number;
  readonly piece: string;
  readonly does: string;
  readonly run?: string;
  readonly call?: string;
  readonly note?: string;
  readonly done: boolean;
  readonly skipped?: boolean;
  readonly result?: string;
}

export interface Carried {
  readonly command: string;
  readonly outcome: Outcome;
  readonly says: readonly string[];
  readonly facts: JsonObject;
  readonly refusals: readonly Refusal[];
  readonly steps: readonly StepReport[];
  readonly error?: string;
}

const commandOf = (step: Step): string | undefined =>
  step.run ? shown(step.run) : (step.shell ?? undefined);

function reportOf(step: Step, n: number, done: boolean, result?: string): StepReport {
  const run = commandOf(step);
  const note = step.note ?? (step.skip !== undefined ? `Skipped: ${step.skip}.` : undefined);
  return {
    n,
    piece: step.piece,
    does: step.does,
    ...(run !== undefined && { run }),
    ...(step.call !== undefined && { call: step.call }),
    ...(note !== undefined && { note }),
    done,
    ...(step.skip !== undefined && { skipped: true }),
    ...(result !== undefined && { result }),
  };
}

export function carryOut(plan: Plan, yes: boolean): Carried {
  const base = { command: plan.command, says: plan.says, facts: plan.facts, refusals: plan.refusals };
  const planned = plan.steps.map((step, i) => reportOf(step, i + 1, false));
  if (plan.refusals.length > 0) return { ...base, outcome: 'refused', steps: planned };
  if (plan.steps.length === 0) return { ...base, outcome: 'nothing', steps: [] };
  if (!yes) return { ...base, outcome: 'planned', steps: planned };
  const reports: StepReport[] = [];
  for (const [i, step] of plan.steps.entries()) {
    if (step.skip !== undefined) {
      reports.push(reportOf(step, i + 1, false));
      continue;
    }
    try {
      if (!step.act)
        throw new MarqueeError('failed', `"${step.does}" has nothing it can do in this version.`);
      reports.push(reportOf(step, i + 1, true, step.act()));
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      reports.push(reportOf(step, i + 1, false), ...planned.slice(i + 1));
      return { ...base, outcome: 'failed', steps: reports, error: `Step ${i + 1} failed: ${said}` };
    }
  }
  return { ...base, outcome: 'done', steps: reports };
}

export const exitOf = (carried: Carried): number =>
  carried.outcome === 'refused' || carried.outcome === 'failed' ? 1 : 0;

export function textOf(carried: Carried): string {
  const lines = [...carried.says];
  if (carried.steps.length > 0) {
    if (lines.length > 0) lines.push('');
    const width = String(carried.steps.length).length;
    for (const step of carried.steps) {
      const mark = step.done
        ? '  (done)'
        : carried.outcome !== 'planned' && step.skipped
          ? '  (skipped)'
          : '';
      lines.push(`${String(step.n).padStart(width + 1)}. ${step.does}${mark}`);
      const indent = ' '.repeat(width + 3);
      if (step.run !== undefined) lines.push(`${indent}${step.run}`);
      if (step.call !== undefined) lines.push(`${indent}${step.call}`);
      if (step.note !== undefined) lines.push(`${indent}${step.note}`);
      if (step.result !== undefined) lines.push(...step.result.split('\n').map((line) => `${indent}${line}`));
    }
  }
  if (carried.refusals.length > 0) {
    lines.push('', 'Refused:');
    for (const refusal of carried.refusals) lines.push(`  ${refusal.gate}: ${refusal.says}`);
  }
  lines.push('', closing(carried));
  return `${lines.join('\n').replace(/^\n+/, '')}\n`;
}

function closing(carried: Carried): string {
  if (carried.outcome === 'planned') return 'Nothing was done. Run again with --yes to do it.';
  if (carried.outcome === 'refused') return 'Nothing was done: fix what is refused, then plan again.';
  if (carried.outcome === 'nothing') return 'There is nothing to do.';
  if (carried.outcome === 'failed')
    return `${carried.error ?? 'A step failed.'} The steps after it were not run.`;
  return 'Done.';
}

export function jsonOf(carried: Carried): JsonObject {
  return {
    v: 1,
    command: carried.command,
    ok: carried.outcome !== 'refused' && carried.outcome !== 'failed',
    outcome: carried.outcome,
    facts: carried.facts,
    refusals: carried.refusals.map((refusal) => ({ gate: refusal.gate, says: refusal.says })),
    steps: carried.steps.map((step) => ({ ...step }) as unknown as JsonObject),
    ...(carried.error !== undefined && { error: carried.error }),
  };
}

export function refuse(gate: string, says: string): never {
  throw new MarqueeError('refused', `${gate}: ${says}`);
}
