import { spawnSync } from 'node:child_process';
import { MarqueeError } from './errors.ts';

export interface Ran {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly cwd?: string;
  readonly input?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export type Runner = (program: string, args: readonly string[], options?: RunOptions) => Ran;

export const spawnRunner: Runner = (program, args, options = {}) => {
  const done = spawnSync(program, [...args], {
    cwd: options.cwd,
    input: options.input,
    env: options.env ? { ...process.env, ...options.env } : process.env,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (done.error) return { status: 127, stdout: '', stderr: done.error.message };
  return { status: done.status ?? 1, stdout: done.stdout ?? '', stderr: done.stderr ?? '' };
};

export const quote = (value: string): string =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;

export const shown = (argv: readonly string[]): string => argv.map(quote).join(' ');

export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-z][a-z-]*)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? quote(values[name]!) : whole,
  );
}

export function placeholdersIn(template: string): string[] {
  return [...template.matchAll(/\{([a-z][a-z-]*)\}/g)].map((match) => match[1]!);
}

export function must(ran: Ran, what: string): string {
  if (ran.status !== 0) {
    const said = `${ran.stderr}${ran.stdout}`.trim();
    throw new MarqueeError('failed', `${what} failed${said ? `:\n${said}` : '.'}`);
  }
  return ran.stdout;
}
