import type { Gate, Moment } from '../config/types.ts';
import type { Context } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import { fill } from '../shell.ts';

export interface Verdict {
  readonly gate: string;
  readonly ok: boolean;
  readonly says: string;
  readonly command?: string;
  readonly exit?: number;
  readonly json?: unknown;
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
  const ran = ctx.run('sh', ['-c', command], { cwd: ctx.config.root });
  const parsed = parseJson(ran.stdout);
  if (!parsed.ok) {
    return {
      gate: gate.name,
      ok: false,
      says: `It exited with ${ran.status} and printed no JSON${ran.stderr.trim() ? `: ${ran.stderr.trim().split('\n').at(-1)}` : '.'}`,
      command,
      exit: ran.status,
    };
  }
  const saysOk = isObject(parsed.value) && typeof parsed.value.ok === 'boolean' ? parsed.value.ok : null;
  const ok = ran.status === 0 && saysOk !== false;
  const why =
    ran.status !== 0
      ? `It exited with ${ran.status}.`
      : saysOk === false
        ? 'It exited with 0, and its JSON says "ok": false.'
        : 'It passed.';
  return { gate: gate.name, ok, says: why, command, exit: ran.status, json: parsed.value };
}
