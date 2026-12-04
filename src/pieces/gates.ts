import type { Gate, Moment } from '../config/types.ts';
import { type Context, runCommand } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import { fill } from '../shell.ts';
import { validatorFor } from '../config/schema.ts';

export const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' ').trim();

export interface Annotation {
  readonly file: string;
  readonly line: number;
  readonly endLine?: number;
  readonly level: 'error' | 'warning' | 'notice';
  readonly message: string;
  readonly title?: string;
}

export interface Link {
  readonly title: string;
  readonly url: string;
  readonly kind?: 'preview' | 'report' | 'run' | 'docs';
}

export interface Answer {
  readonly ok: boolean;
  readonly summary: string;
  readonly details?: string;
  readonly annotations?: readonly Annotation[];
  readonly links?: readonly Link[];
}

export interface Verdict extends Answer {
  readonly gate: string;
  readonly says: string;
  readonly command?: string;
  readonly exit?: number;
  readonly json?: unknown;
}

export function answerOf(value: unknown): Answer | null {
  if (!validatorFor('check#/$defs/answer')(value)) return null;
  const { ok, summary, details, annotations, links } = value as Answer;
  return {
    ok,
    summary,
    ...(details === undefined ? {} : { details }),
    ...(annotations === undefined ? {} : { annotations }),
    ...(links === undefined ? {} : { links }),
  };
}

export const gatesAt = (ctx: Context, moment: Moment, ring?: string): Gate[] =>
  ctx.config.gates.filter(
    (gate) =>
      gate.at.includes(moment) &&
      (moment !== 'ring' || ring === undefined || gate.rings === null || gate.rings.includes(ring)),
  );

export function commandOf(gate: Gate, values: Readonly<Record<string, string>>): string {
  return fill(gate.run, values);
}

export function runGate(ctx: Context, gate: Gate, values: Readonly<Record<string, string>>): Verdict {
  const command = commandOf(gate, values);
  const ran = runCommand(ctx, command);
  const parsed = parseJson(ran.stdout);
  if (!parsed.ok) {
    const says = `It exited with ${ran.status} and printed no JSON${ran.stderr.trim() ? `: ${ran.stderr.trim().split('\n').at(-1)}` : '.'}`;
    return { gate: gate.name, ok: false, says, summary: oneLine(says), command, exit: ran.status };
  }
  const saysOk = isObject(parsed.value) && typeof parsed.value.ok === 'boolean' ? parsed.value.ok : null;
  const ok = ran.status === 0 && saysOk !== false;
  const why =
    ran.status !== 0
      ? `It exited with ${ran.status}.`
      : saysOk === false
        ? 'It exited with 0, and its JSON says "ok": false.'
        : 'It passed.';
  const { summary, ...more } = answerOf(parsed.value) ?? { summary: why };
  return {
    gate: gate.name,
    ...more,
    ok,
    says: why,
    summary,
    command,
    exit: ran.status,
    json: parsed.value,
  };
}
