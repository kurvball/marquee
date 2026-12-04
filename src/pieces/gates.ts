import type { Gate, Moment } from '../config/types.ts';
import { type Context, runCommand } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import { fill } from '../shell.ts';
import { problemsOf, validatorFor } from '../config/schema.ts';

export const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' ').trim();

export function shortened(text: string): string {
  const line = oneLine(text);
  return line.length <= 200 ? line : `${line.slice(0, 199)}…`;
}

export interface Annotation {
  readonly file: string;
  readonly line?: number;
  readonly endLine?: number;
  readonly column?: number;
  readonly endColumn?: number;
  readonly level: 'error' | 'warning' | 'notice';
  readonly title?: string;
  readonly message: string;
  readonly id?: string;
}

export interface Link {
  readonly title: string;
  readonly url: string;
  readonly kind?: string;
}

export interface Tool {
  readonly name: string;
  readonly version?: string;
}

export interface Answer {
  readonly ok: boolean;
  readonly summary: string;
  readonly details?: string;
  readonly annotations?: readonly Annotation[];
  readonly links?: readonly Link[];
  readonly tool?: Tool;
}

export interface Verdict extends Answer {
  readonly gate: string;
  readonly says: string;
  readonly command?: string;
  readonly exit?: number;
  readonly json?: unknown;
}

function only<T>(value: unknown, keys: readonly string[]): T {
  const from = value as Record<string, unknown>;
  return Object.fromEntries(
    keys.filter((key) => from[key] !== undefined).map((key) => [key, from[key]]),
  ) as T;
}

const ANNOTATION = ['file', 'line', 'endLine', 'column', 'endColumn', 'level', 'title', 'message', 'id'];

export function answerOf(value: unknown): Answer | null {
  if (!validatorFor('check#/$defs/answer')(value)) return null;
  const read = value as Answer;
  return {
    ...only<Answer>(read, ['ok', 'summary', 'details']),
    ...(read.annotations === undefined
      ? {}
      : { annotations: read.annotations.map((each) => only<Annotation>(each, ANNOTATION)) }),
    ...(read.links === undefined
      ? {}
      : { links: read.links.map((each) => only<Link>(each, ['title', 'url', 'kind'])) }),
    ...(read.tool === undefined ? {} : { tool: only<Tool>(read.tool, ['name', 'version']) }),
  };
}

const ANSWER = new Set(['v', 'ok', 'summary', 'details', 'annotations', 'links', 'tool']);

export function answerProblem(value: unknown, claimed = false): string | null {
  if (!isObject(value) || !('v' in value)) return null;
  const own =
    !claimed && !('summary' in value) && Object.keys(value).some((key) => !ANSWER.has(key.toLowerCase()));
  if (own) return null;
  const validate = validatorFor('check#/$defs/answer');
  return validate(value) ? null : (problemsOf(validate.errors)[0] ?? 'it is malformed.');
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
    return { gate: gate.name, ok: false, says, summary: shortened(says), command, exit: ran.status };
  }
  const saysOk = isObject(parsed.value) && typeof parsed.value.ok === 'boolean' ? parsed.value.ok : null;
  const ok = ran.status === 0 && saysOk !== false;
  const erred = ran.status > 1 || ran.status < 0;
  const error =
    erred &&
    isObject(parsed.value) &&
    isObject(parsed.value.error) &&
    typeof parsed.value.error.says === 'string'
      ? oneLine(parsed.value.error.says)
      : null;
  const verdict = erred
    ? `It exited with ${ran.status}: an error, not a verdict.${error === null ? '' : ` ${error}`}`
    : ran.status === 1
      ? saysOk === true
        ? 'It exited with 1, though its answer says "ok": true.'
        : 'It exited with 1.'
      : saysOk === false
        ? 'It exited with 0, and its JSON says "ok": false.'
        : 'It passed.';
  const problem = erred ? null : answerProblem(parsed.value, /(?:^|\s)--gate(?=\s|=|$)/.test(command));
  const why =
    problem === null ? verdict : `${verdict} Its gate answer doesn't match the contract: ${problem}`;
  const { summary, ...more } = answerOf(parsed.value) ?? {
    summary: shortened(error === null ? why : `Couldn't answer: ${error}`),
  };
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
