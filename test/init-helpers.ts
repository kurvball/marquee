import { parse } from 'yaml';
import { cli } from './helpers.ts';

export const pkg = (fields: Record<string, unknown>): string => `${JSON.stringify(fields, null, 2)}\n`;

export interface Init {
  readonly code: number;
  readonly json: {
    ok: boolean;
    outcome: string;
    facts: { config: string; found: { what: string; from: string; becomes: string | null; note?: string }[] };
    refusals: { gate: string; says: string }[];
  };
  readonly config: Record<string, unknown>;
}

export function init(dir: string, ...args: string[]): Init {
  const said = cli(dir, ['init', '--json', ...args]);
  const json = JSON.parse(said.out) as Init['json'];
  return { code: said.code, json, config: parse(json.facts.config) as Record<string, unknown> };
}
