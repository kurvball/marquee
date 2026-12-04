import { MarqueeError } from './errors.ts';

export interface Parsed {
  readonly positional: readonly string[];
  readonly flags: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, string>;
}

export function parseArgs(
  args: readonly string[],
  valued: readonly string[],
  booleans: readonly string[],
): Parsed {
  const positional: string[] = [];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (/^-[^-]/.test(arg)) {
      throw new MarqueeError('usage', `marquee's options start with two dashes: ${arg} isn't one of them.`);
    }
    if (!arg.startsWith('--') || arg === '--') {
      positional.push(arg);
      continue;
    }
    const [name, inline] = arg.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    if (booleans.includes(name)) {
      if (inline !== undefined) throw new MarqueeError('usage', `--${name} takes no value.`);
      flags.add(name);
    } else if (valued.includes(name)) {
      const value = inline ?? args[(i += 1)];
      if (value === undefined || (inline === undefined && value.startsWith('--')))
        throw new MarqueeError('usage', `--${name} takes a value.`);
      values.set(name, value);
    } else {
      throw new MarqueeError('usage', `marquee doesn't know the option --${name}.`);
    }
  }
  return { positional, flags, values };
}
