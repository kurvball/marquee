#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './args.ts';
import { check, checkJson, checkOk, checkText, reservedOf } from './commands/check.ts';
import { docsPlan } from './commands/docs.ts';
import { forwardPlan, hotfixPlan } from './commands/hotfix.ts';
import { promotionPlan } from './commands/plan.ts';
import { releasePlan } from './commands/release.ts';
import { versionPlan } from './commands/version.ts';
import { loadConfig } from './config/load.ts';
import type { Moment } from './config/types.ts';
import { Git } from './git.ts';
import { guard } from './pieces/names.ts';
import { statusJson, statusOf, statusText } from './commands/status.ts';
import { type Context, contextFor, type Env } from './context.ts';
import { exitCodeOf, MarqueeError } from './errors.ts';
import { printed } from './json.ts';
import { carryOut, exitOf, jsonOf, type Plan, textOf } from './plan.ts';
import { type Runner, spawnRunner } from './shell.ts';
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
const VALUED: Readonly<Record<string, readonly string[]>> = {
  plan: ['release'],
  check: ['at', 'base', 'only'],
  docs: ['out'],
  hotfix: ['pr', 'commit'],
};
const FLAGS: Readonly<Record<string, readonly string[]>> = {
  version: ['yes'],
  release: ['yes'],
  docs: ['yes'],
  hotfix: ['yes', 'forward'],
};
const MOMENTS: readonly string[] = ['pr', 'release', 'hotfix', 'ring'];

function names(rest: readonly string[], io: Io): number {
  const configAt = rest.indexOf('--config');
  const explicit = configAt === -1 ? undefined : rest[configAt + 1];
  const args = configAt === -1 ? [...rest] : rest.filter((_, i) => i !== configAt && i !== configAt + 1);
  const config = loadConfig(io.cwd, explicit);
  const ctx = { config, env: io.env, git: new Git(config.root, io.run ?? spawnRunner) };
  const reserved = reservedOf(ctx);
  if (reserved.size === 0)
    throw new MarqueeError('config', 'marquee.yaml reserves no names: `names.reserved` is empty or missing.');
  const said = guard(args, {
    root: ctx.git.out(['rev-parse', '--show-toplevel']),
    reserved,
    eventPath: io.env.GITHUB_EVENT_PATH,
    stdin: () => readFileSync(0, 'utf8'),
  });
  if (said.out) io.out(said.out);
  if (said.err) io.err(said.err);
  return said.code;
}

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
  if (command === 'names') return names(rest, io);
  const valued = [...COMMON_VALUED, ...(VALUED[command] ?? [])];
  const flags = [...COMMON_FLAGS, ...(FLAGS[command] ?? [])];
  if (!isCommand(command)) {
    throw new MarqueeError(
      'usage',
      `marquee doesn't know the command \`${command}\`. Run marquee help for the list.`,
    );
  }
  const args = parseArgs(rest, valued, flags);
  const ctx = (): Context =>
    contextFor({
      cwd: io.cwd,
      config: args.values.get('config'),
      record: args.values.get('record'),
      env: io.env,
      run: io.run,
      now: io.now,
    });
  const json = args.flags.has('json');
  const yes = args.flags.has('yes');
  const carry = (plan: Plan, acts: boolean): number => {
    const carried = carryOut(plan, acts && yes);
    io.out(json ? printed(jsonOf(carried)) : textOf(carried));
    return exitOf(carried);
  };
  if (command === 'status') {
    if (args.positional.length > 0) throw new MarqueeError('usage', 'marquee status takes no arguments.');
    const status = statusOf(ctx());
    io.out(json ? printed(statusJson(status)) : statusText(status));
    return 0;
  }
  if (command === 'plan') {
    const [ring, ...extra] = args.positional;
    if (ring === undefined || extra.length > 0)
      throw new MarqueeError('usage', 'marquee plan takes one ring: marquee plan <ring> [--release <tag>].');
    return carry(promotionPlan(ctx(), ring, args.values.get('release')), false);
  }
  if (args.positional.length > 0) throw new MarqueeError('usage', `marquee ${command} takes no arguments.`);
  if (command === 'check') {
    const at = args.values.get('at') ?? 'pr';
    if (!MOMENTS.includes(at))
      throw new MarqueeError('usage', `--at is pr, release, hotfix or ring, not ${at}.`);
    const context = ctx();
    const checked = check(context, {
      at: at as Moment,
      base: args.values.get('base') ?? `origin/${context.config.lines.main}`,
      only: args.values.has('only') ? args.values.get('only')!.split(',').filter(Boolean) : null,
    });
    io.out(json ? printed(checkJson(checked)) : checkText(checked));
    return checkOk(checked) ? 0 : 1;
  }
  if (command === 'version') return carry(versionPlan(ctx()), true);
  if (command === 'release') return carry(releasePlan(ctx()), true);
  if (command === 'docs') return carry(docsPlan(ctx(), args.values.get('out') ?? '_site'), true);
  if (command === 'hotfix') {
    const list = (name: string): string[] => (args.values.get(name) ?? '').split(',').filter(Boolean);
    if (args.flags.has('forward')) return carry(forwardPlan(ctx()), true);
    const prs = list('pr').map((each) => {
      const number = Number(each.replace(/^#/, ''));
      if (!Number.isInteger(number) || number < 1)
        throw new MarqueeError('usage', `--pr takes pull request numbers, not ${each}.`);
      return number;
    });
    return carry(hotfixPlan(ctx(), { prs, commits: list('commit') }), true);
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
