import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Ring } from '../config/types.ts';
import type { Context } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import type { Refusal, Step } from '../plan.ts';
import type { PreviewApp } from '../relay/answers.ts';
import { VERSION } from '../version.ts';
import { secretsOf } from './desktop.ts';
import { type Apps, fly, flyOf, flyStep, UNKNOWN } from './fly.ts';
import { tailOf } from './units.ts';

export const ANSWERS_TOKEN = 'MARQUEE_ANSWERS_TOKEN';

export interface Relay {
  readonly app: string;
  readonly org: string;
  readonly previews: readonly PreviewApp[];
}

export function relaysOf(ctx: Context, ring: Ring): Relay[] {
  const relays = new Map<string, { org: string; previews: PreviewApp[] }>();
  for (const name of ring.previews) {
    const target = flyOf(ctx.config.targets.find((each) => each.name === name)!);
    if (target.answers === null) continue;
    const relay = relays.get(target.answers) ?? { org: target.org, previews: [] };
    relay.previews.push({ app: target.app, environment: `${ring.name}/${target.app}` });
    relays.set(target.answers, relay);
  }
  return [...relays].map(([app, relay]) => ({ app, ...relay }));
}

export function relayVersion(ctx: Context, relay: Relay): string | null {
  const ran = ctx.run('curl', ['-fsS', '--max-time', '10', `https://${relay.app}.fly.dev/version`]);
  const parsed = ran.status === 0 ? parseJson(ran.stdout) : null;
  return parsed?.ok && isObject(parsed.value) && typeof parsed.value.marquee === 'string'
    ? parsed.value.marquee
    : null;
}

const source = (): { path: string; name: string } => {
  const ts = fileURLToPath(new URL('../relay/answers.ts', import.meta.url));
  return existsSync(ts)
    ? { path: ts, name: 'answers.mts' }
    : { path: fileURLToPath(new URL('../relay/answers.js', import.meta.url)), name: 'answers.mjs' };
};

export const relayFolder = (relay: Relay): string => join('.marquee', 'answers', relay.app);

function writeRelay(ctx: Context, relay: Relay): void {
  const folder = join(ctx.config.root, relayFolder(relay));
  const { path, name } = source();
  mkdirSync(folder, { recursive: true });
  copyFileSync(path, join(folder, name));
  writeFileSync(
    join(folder, 'Dockerfile'),
    [
      'FROM node:24-alpine',
      'WORKDIR /relay',
      `COPY ${name} /relay/${name}`,
      'USER node',
      'ENV PORT=8080',
      `CMD ["node", "/relay/${name}"]`,
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(folder, 'fly.toml'),
    [
      `app = '${relay.app}'`,
      '',
      '[build]',
      "  dockerfile = 'Dockerfile'",
      '',
      '[env]',
      `  MARQUEE_REPOSITORY = '${ctx.repository}'`,
      `  MARQUEE_PREVIEWS = '${JSON.stringify(relay.previews)}'`,
      `  MARQUEE_VERSION = '${VERSION}'`,
      '',
      '[http_service]',
      '  internal_port = 8080',
      '  force_https = true',
      "  auto_stop_machines = 'stop'",
      '  auto_start_machines = true',
      '  min_machines_running = 0',
      '',
      '[[http_service.checks]]',
      "  grace_period = '5s'",
      "  interval = '30s'",
      "  method = 'GET'",
      "  path = '/version'",
      "  timeout = '5s'",
      '',
      '[[vm]]',
      "  memory = '256mb'",
      "  cpu_kind = 'shared'",
      '  cpus = 1',
      '',
    ].join('\n'),
  );
}

export function relayRefusals(ctx: Context, relays: readonly Relay[], acting: boolean): Refusal[] {
  if (relays.length === 0) return [];
  const refusals: Refusal[] = [];
  if (ctx.repository === null)
    refusals.push({
      gate: 'answers',
      says: "Marquee can't tell which repository the answers relay writes to: set `repository` in marquee.yaml, or give an `origin` remote on github.com.",
    });
  if (acting && !(secretsOf(ctx)[ANSWERS_TOKEN] || ctx.env[ANSWERS_TOKEN]))
    refusals.push({
      gate: 'answers',
      says: `${ANSWERS_TOKEN} isn't set, so the answers relay ${relays.map((each) => each.app).join(', ')} couldn't write to the pull request: give the job the secret, a fine-grained token on ${ctx.repository ?? 'the repository'} with Pull requests: write and Deployments: read.`,
    });
  return refusals;
}

export function relaySteps(ctx: Context, relay: Relay, apps: Apps): Step[] {
  const there = apps.known && apps.names.has(relay.app);
  const folder = relayFolder(relay);
  const args = ['deploy', folder, '--app', relay.app, '--remote-only', '--ha=false'];
  return [
    flyStep(
      ctx,
      `Make the app ${relay.app} in ${relay.org}, which takes answers from the previews`,
      ['apps', 'create', relay.app, '--org', relay.org],
      there ? { skip: `${relay.app} is already there` } : apps.known ? {} : { note: `${UNKNOWN} new.` },
    ),
    flyStep(
      ctx,
      `Give ${relay.app} ${ANSWERS_TOKEN}, the token it writes answers to the pull request with`,
      ['secrets', 'import', '--app', relay.app, '--stage'],
      { note: 'The value goes to Fly on stdin, and is not printed.' },
      () => `${ANSWERS_TOKEN}="""${secretsOf(ctx)[ANSWERS_TOKEN] || ctx.env[ANSWERS_TOKEN] || ''}"""`,
    ),
    {
      piece: 'previews',
      does: `Deploy Marquee ${VERSION}'s answers relay to ${relay.app}, for ${relay.previews.map((each) => each.app).join(' and ')}`,
      run: ['fly', ...args],
      note: `Marquee writes ${folder}/ first: its Dockerfile, fly.toml and relay.`,
      act: () => {
        writeRelay(ctx, relay);
        const ran = fly(ctx, args);
        if (ran.status !== 0) throw new Error(`fly deploy ${folder} failed: ${tailOf(ran)}`);
        return undefined;
      },
    },
  ];
}
