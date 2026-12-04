#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './args.ts';
import { promotionPlan } from './commands/plan.ts';
import { statusJson, statusOf, statusText } from './commands/status.ts';
import { contextFor, type Env } from './context.ts';
import { exitCodeOf, MarqueeError } from './errors.ts';
import { printed } from './json.ts';
import { carryOut, exitOf, jsonOf, textOf } from './plan.ts';
import type { Runner } from './shell.ts';
import { commandHelp, helpText, isCommand } from './usage.ts';
import { VERSION } from './version.ts';

export interface Io {
  readonly cwd: string;
  readonly env: Env;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly run?: Runner;
  readonly now?: () => Date;
}

const COMMON_VALUED = ['config', 'record'];
const COMMON_FLAGS = ['json'];

function dispatch(argv: readonly string[], io: Io): number {
  const [command, ...rest] = argv;
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    if (rest[0] !== undefined && !isCommand(rest[0])) {
      throw new MarqueeError(
        'usage',
        `marquee doesn't know the command \`${rest[0]}\`. Run marquee help for the list.`,
      );
    }
    io.out(rest[0] === undefined ? helpText() : commandHelp(rest[0]));
    return 0;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    if (!isCommand(command)) {
      throw new MarqueeError(
        'usage',
        `marquee doesn't know the command \`${command}\`. Run marquee help for the list.`,
      );
    }
    io.out(commandHelp(command));
    return 0;
  }
  if (command === '--version' || command === '-v') {
    io.out(`${VERSION}\n`);
    return 0;
  }
  if (command === 'status') {
    const args = parseArgs(rest, COMMON_VALUED, COMMON_FLAGS);
    if (args.positional.length > 0) throw new MarqueeError('usage', 'marquee status takes no arguments.');
    const ctx = contextFor({
      cwd: io.cwd,
      config: args.values.get('config'),
      record: args.values.get('record'),
      env: io.env,
      run: io.run,
      now: io.now,
    });
    const status = statusOf(ctx);
    io.out(args.flags.has('json') ? printed(statusJson(status)) : statusText(status));
    return 0;
  }
  if (command === 'plan') {
    const args = parseArgs(rest, [...COMMON_VALUED, 'release'], COMMON_FLAGS);
    const [ring, ...extra] = args.positional;
    if (ring === undefined || extra.length > 0)
      throw new MarqueeError('usage', 'marquee plan takes one ring: marquee plan <ring> [--release <tag>].');
    const ctx = contextFor({
      cwd: io.cwd,
      config: args.values.get('config'),
      record: args.values.get('record'),
      env: io.env,
      run: io.run,
      now: io.now,
    });
    const carried = carryOut(promotionPlan(ctx, ring, args.values.get('release')), false);
    io.out(args.flags.has('json') ? printed(jsonOf(carried)) : textOf(carried));
    return exitOf(carried);
  }
  throw new MarqueeError(
    'usage',
    `marquee doesn't know the command \`${command}\`. Run marquee help for the list.`,
  );
}

export function main(argv: readonly string[], io: Io): number {
  try {
    return dispatch(argv, io);
  } catch (caught) {
    const error =
      caught instanceof MarqueeError
        ? caught
        : new MarqueeError(
            'failed',
            `Marquee stopped on something it didn't expect: ${caught instanceof Error ? caught.message : String(caught)}. This is a bug in Marquee; please report it with the command you ran.`,
          );
    if (!(caught instanceof MarqueeError) && io.env.MARQUEE_DEBUG && caught instanceof Error)
      io.err(`${caught.stack}\n`);
    if (argv.includes('--json'))
      io.out(printed({ v: 1, ok: false, error: { code: error.code, says: error.message } }));
    else io.err(`${error.message}\n`);
    return exitCodeOf(error.code);
  }
}

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2), {
    cwd: process.cwd(),
    env: process.env,
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
