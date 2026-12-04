import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from '../context.ts';
import { parseJson, printed } from '../json.ts';
import { type Diff, diffSize, jsonDiff } from './jsondiff.ts';

export interface Told {
  readonly file: string;
  readonly diffFile: string | null;
  readonly diff: Diff | null;
  readonly from: string | null;
}

export function runTold(ctx: Context, command: string, out: string, previous: string | null): Told {
  const ran = ctx.run('sh', ['-c', command], { cwd: ctx.config.root });
  if (ran.status !== 0) throw new Error(`${command} failed: ${`${ran.stderr}${ran.stdout}`.trim()}`);
  const now = parseJson(ran.stdout);
  if (!now.ok) throw new Error(`${command} printed no JSON: ${now.why}`);
  const file = join(out, 'told.json');
  writeFileSync(file, printed(now.value));
  const before = previous === null ? null : ctx.record.asset(previous, 'told.json');
  const parsed = before === null ? null : parseJson(before);
  if (previous === null || parsed === null || !parsed.ok)
    return { file, diffFile: null, diff: null, from: previous };
  const diff = jsonDiff(parsed.value, now.value);
  const diffFile = join(out, 'told-diff.json');
  writeFileSync(diffFile, printed({ v: 1, from: previous, ...diff }));
  return { file, diffFile, diff, from: previous };
}

export function toldSummary(told: Told | null): string[] {
  if (told === null) return [];
  if (told.diff === null) {
    return [
      '### What agents are told',
      '',
      `\`told.json\` holds what agents are told at this release${told.from ? `; ${told.from} has none to compare with` : ''}.`,
    ];
  }
  const size = diffSize(told.diff);
  if (size === 0) return ['### What agents are told', '', `Nothing changed since ${told.from}.`];
  const parts = [
    told.diff.added.length > 0 ? `${told.diff.added.length} added` : '',
    told.diff.removed.length > 0 ? `${told.diff.removed.length} removed` : '',
    told.diff.changed.length > 0 ? `${told.diff.changed.length} changed` : '',
  ].filter(Boolean);
  return ['### What agents are told', '', `${parts.join(', ')} since ${told.from}: see \`told-diff.json\`.`];
}
