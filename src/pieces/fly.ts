import { existsSync, realpathSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import type { Ring, Target } from '../config/types.ts';
import { type Context, onRecord, runCommand, WITHHELD, withheld } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import type { Refusal, Step } from '../plan.ts';
import type { Deployment } from '../record/types.ts';
import { fill } from '../shell.ts';
import { secretsOf } from './desktop.ts';
import { siteFolder, writeSite } from './site.ts';
import { tailOf } from './units.ts';

export const FLY_TOKEN = 'FLY_API_TOKEN';
export const barOf = (relay: string): string => `https://${relay}.fly.dev/answers.js`;
export const PREVIEW_TASK = 'marquee:preview';

export interface Fly {
  readonly target: string;
  readonly org: string;
  readonly app: string;
  readonly config: string;
  readonly folder: string | null;
  readonly custody: string | null;
  readonly secrets: readonly string[];
  readonly smoke: string | null;
  readonly answers: string | null;
}

export interface Preview {
  readonly fly: Fly;
  readonly app: string;
  readonly address: string;
  readonly environment: string;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function flyOf(target: Target): Fly {
  const options = target.options;
  return {
    target: target.name,
    org: String(options.org),
    app: String(options.app),
    config: text(options.config) ?? 'fly.toml',
    folder: text(options.folder),
    custody: text(options.custody),
    secrets: Array.isArray(options.secrets) ? options.secrets.map(String) : [],
    smoke: text(options.smoke),
    answers: text(options.answers),
  };
}

export function previewsOf(ctx: Context, ring: Ring, pull: number): Preview[] {
  return ring.previews.map((name) => {
    const target = flyOf(ctx.config.targets.find((each) => each.name === name)!);
    const app = target.app.replaceAll('{number}', String(pull));
    return { fly: target, app, address: `https://${app}.fly.dev/`, environment: `${ring.name}/${app}` };
  });
}

export const previewRing = (ctx: Context): Ring | null =>
  ctx.config.rings.find((each) => each.previews.length > 0) ?? null;

export function fly(ctx: Context, args: readonly string[], input?: string) {
  return ctx.run('fly', args, {
    cwd: ctx.config.root,
    env: { ...withheld(), [FLY_TOKEN]: ctx.env[FLY_TOKEN] ?? '', FLY_NO_UPDATE_CHECK: '1' },
    ...(input !== undefined && { input }),
  });
}

function namesIn(stdout: string): string[] | null {
  const parsed = parseJson(stdout);
  if (!parsed.ok || !Array.isArray(parsed.value)) return null;
  return parsed.value.flatMap((each) => {
    const name = isObject(each) ? (each.Name ?? each.name) : undefined;
    return typeof name === 'string' ? [name] : [];
  });
}

export type Apps = { readonly known: true; readonly names: ReadonlySet<string> } | { readonly known: false };

export function appsIn(ctx: Context, org: string, refusals: Refusal[]): Apps {
  if (!ctx.env[FLY_TOKEN]) return { known: false };
  const ran = fly(ctx, ['apps', 'list', '--org', org, '--json']);
  const names = ran.status === 0 ? namesIn(ran.stdout) : null;
  if (names === null) {
    refusals.push({
      gate: 'fly',
      says: `Fly didn't list the apps in ${org}${ran.status === 0 ? ' as JSON' : `: ${tailOf(ran)}`}. Check that FLY_API_TOKEN is an org token for ${org}.`,
    });
    return { known: false };
  }
  return { known: true, names: new Set(names) };
}

export function flyRefusals(
  ctx: Context,
  previews: readonly Preview[],
  acting: boolean,
  up: boolean,
): Refusal[] {
  const refusals: Refusal[] = [];
  const here = ctx.env.MARQUEE_ENVIRONMENT ?? '';
  const job = here.toLowerCase();
  for (const { fly: target, app } of previews) {
    if (app.length > 63)
      refusals.push({
        gate: 'fly',
        says: `${app} is longer than the 63 characters a Fly app's name may hold: shorten \`targets.${target.target}.app\`.`,
      });
  }
  const ring = ctx.config.rings.find((each) => {
    const name = each.name.toLowerCase();
    return job === name || job.startsWith(`${name}/`);
  });
  if (ring)
    refusals.push({
      gate: 'custody',
      says: `This job runs in the GitHub environment \`${here}\`, which holds the ${ring.name} ring's Deployments, and GitHub's own Deployment of the job would mark them inactive: keep the previews' secrets in an environment of their own, such as \`previews\`.`,
    });
  if (up)
    for (const target of new Set(previews.map((each) => each.fly))) {
      const kept = target.secrets.filter((name) =>
        WITHHELD.some((each) => each.toUpperCase() === name.toUpperCase()),
      );
      if (kept.length > 0)
        refusals.push({
          gate: 'custody',
          says: `\`targets.${target.target}.secrets\` names ${kept.join(', ')}, which Marquee keeps from every command it runs: a preview can't have ${kept.length === 1 ? 'it' : 'them'}.`,
        });
      if (target.folder !== null) refusals.push(...folderRefusals(ctx, target, target.folder));
      else if (!existsSync(join(ctx.config.root, target.config)))
        refusals.push({
          gate: 'fly',
          says: `${target.config} isn't there, and Fly builds the \`${target.target}\` target's apps from it: write it, or name another with \`targets.${target.target}.config\`.`,
        });
    }
  if (!acting) return refusals;
  if (!ctx.env[FLY_TOKEN]) {
    const orgs = [...new Set(previews.map((each) => each.fly.org))].join(', ');
    refusals.push({
      gate: 'fly',
      says: `FLY_API_TOKEN isn't set, so Marquee can't reach Fly: give the job the secret, an org token for ${orgs} (fly tokens create org).`,
    });
  }
  if (!up) return refusals;
  for (const target of new Set(previews.map((each) => each.fly))) {
    if (target.secrets.length === 0) continue;
    const custody = ctx.config.custody.find((each) => each.name === target.custody);
    if (custody?.adapter === 'secret-manager') {
      refusals.push({
        gate: 'plan-mode',
        says: `The \`${target.target}\` target's secrets come from Secret Manager, which Marquee only plans in this version: run it without --yes to read the plan.`,
      });
      continue;
    }
    if (
      custody?.adapter === 'github-environment' &&
      ctx.env.GITHUB_ACTIONS === 'true' &&
      here !== custody.environment
    )
      refusals.push({
        gate: 'custody',
        says: `The \`${target.target}\` target's secrets come from the \`${custody.environment}\` environment, and this job runs in ${here ? `\`${here}\`` : 'none'}: give the job \`environment: ${custody.environment}\` and MARQUEE_ENVIRONMENT.`,
      });
    const secrets = secretsOf(ctx);
    const missing = target.secrets.filter((name) => !(secrets[name] || ctx.env[name]));
    if (missing.length > 0)
      refusals.push({
        gate: 'custody',
        says: `${target.custody} holds no ${missing.join(', ')}, which the \`${target.target}\` target's apps need.`,
      });
    const odd = target.secrets.filter((name) => /"""|\r/.test(secrets[name] || ctx.env[name] || ''));
    if (odd.length > 0)
      refusals.push({
        gate: 'custody',
        says: `fly secrets import can't take ${odd.join(', ')} as ${target.custody} holds ${odd.length === 1 ? 'it' : 'them'}: a value may hold neither """ nor a carriage return.`,
      });
  }
  return refusals;
}

const folderThere = (ctx: Context, folder: string): boolean => {
  const path = join(ctx.config.root, folder);
  return existsSync(path) && statSync(path).isDirectory();
};

function folderRefusals(ctx: Context, target: Fly, folder: string): Refusal[] {
  if (!folderThere(ctx, folder)) return [];
  const real = realpathSync(join(ctx.config.root, folder));
  const into = join(realpathSync(ctx.config.root), '.marquee');
  if (into === real || into.startsWith(`${real}${sep}`))
    return [
      {
        gate: 'fly',
        says: `\`targets.${target.target}.folder\` is ${folder}, which holds .marquee/, where Marquee writes the copy it deploys: name a folder inside it.`,
      },
    ];
  if (!existsSync(join(real, 'index.html')))
    return [
      {
        gate: 'fly',
        says: `${folder} holds no index.html, the page each of the \`${target.target}\` target's previews opens on.`,
      },
    ];
  return [];
}

export function flyStep(
  ctx: Context,
  does: string,
  args: readonly string[],
  extra: Partial<Step> = {},
  input?: () => string,
): Step {
  return {
    piece: 'previews',
    does,
    run: ['fly', ...args],
    ...extra,
    act: () => {
      const ran = fly(ctx, args, input?.());
      if (ran.status === 0) return undefined;
      const said = input
        ? `exit ${ran.status}, and its output isn't shown, as it may hold a secret`
        : tailOf(ran);
      throw new Error(`fly ${args.slice(0, 2).join(' ')} failed: ${said}`);
    },
  };
}

export const UNKNOWN =
  "Marquee can't ask Fly which apps are there without FLY_API_TOKEN, so it plans this one as";

function secretsInput(ctx: Context, target: Fly): string {
  const secrets = secretsOf(ctx);
  return target.secrets.map((name) => `${name}="""${secrets[name] || ctx.env[name] || ''}"""`).join('\n');
}

export function upSteps(ctx: Context, preview: Preview, apps: Apps, pull: number, commit: string): Step[] {
  const { fly: target, app, address } = preview;
  if (target.folder !== null && !folderThere(ctx, target.folder))
    return [
      {
        piece: 'previews',
        does: `Bring ${app} up as #${pull}'s preview of ${target.folder}`,
        skip: `${target.folder} isn't there, so ${app} stays as it was: put the folder there first, such as Rehearse's static copy of its stage, which marquee-preview.yml's \`artifact\` input downloads`,
      },
    ];
  const there = apps.known && apps.names.has(app);
  const steps: Step[] = [
    flyStep(
      ctx,
      `Make the app ${app} in ${target.org}, for #${pull}'s preview`,
      ['apps', 'create', app, '--org', target.org],
      there ? { skip: `${app} is already there` } : apps.known ? {} : { note: `${UNKNOWN} new.` },
    ),
  ];
  if (target.secrets.length > 0)
    steps.push(
      flyStep(
        ctx,
        `Give ${app} ${target.secrets.join(', ')} from ${target.custody}, for its next deploy`,
        ['secrets', 'import', '--app', app, '--stage'],
        { note: 'The values go to Fly on stdin, and none is printed.' },
        () => secretsInput(ctx, target),
      ),
    );
  const live = livePreviews(ctx, preview);
  if (live.length > 0)
    steps.push(inactiveStep(ctx, preview, live, pull, 'before the app changes', 'replaced'));
  steps.push(deployStep(ctx, preview, pull, commit));
  if (target.smoke !== null) {
    const command = fill(target.smoke, { url: address });
    steps.push({
      piece: 'previews',
      does: `Smoke the preview at ${address}`,
      shell: command,
      act: () => {
        const ran = runCommand(ctx, command);
        if (ran.status !== 0) throw new Error(`${command} failed: ${tailOf(ran)}`);
        return undefined;
      },
    });
  }
  steps.push({
    piece: 'previews',
    does: `Record ${address} as #${pull}'s preview, a Deployment of ${commit.slice(0, 12)} in ${preview.environment}`,
    call: onRecord(
      ctx,
      `gh api repos/${ctx.repository ?? '<repository>'}/deployments`,
      `a Deployment, task ${PREVIEW_TASK}`,
    ),
    act: () => {
      const made = ctx.record.createDeployment({
        environment: preview.environment,
        ref: commit,
        task: PREVIEW_TASK,
        payload: { pull, app, address, target: target.target },
        description: `#${pull}'s preview`,
        production: false,
      });
      ctx.record.setDeploymentState(made.id, 'success', `#${pull}'s preview`, address);
      return `Deployment ${made.id}.`;
    },
  });
  return steps;
}

function deployStep(ctx: Context, preview: Preview, pull: number, commit: string): Step {
  const { fly: target, app } = preview;
  const bar = target.answers === null ? null : barOf(target.answers);
  const rest = [
    '--remote-only',
    '--ha=false',
    '--image-label',
    `pr-${pull}-${commit.slice(0, 12)}`,
    '--env',
    `MARQUEE_PULL_REQUEST=${pull}`,
    '--env',
    `MARQUEE_COMMIT=${commit}`,
    ...(bar === null ? [] : ['--env', `MARQUEE_ANSWERS=${bar}`]),
  ];
  if (target.folder === null)
    return flyStep(ctx, `Deploy ${commit.slice(0, 12)} to ${app}, built by Fly from ${target.config}`, [
      'deploy',
      '--app',
      app,
      '--config',
      target.config,
      ...rest,
      ...(bar === null ? [] : ['--build-arg', `MARQUEE_ANSWERS=${bar}`]),
    ]);
  const folder = target.folder;
  const into = siteFolder(app);
  const step = flyStep(
    ctx,
    `Deploy ${folder} to ${app} as #${pull}'s preview, served by Marquee's static server${bar === null ? '' : ' with the answers bar'}`,
    ['deploy', into, '--app', app, ...rest],
    { note: `Marquee writes ${into}/ first: the folder, its Dockerfile, fly.toml and server.` },
  );
  return {
    ...step,
    act: () => {
      writeSite(ctx.config.root, folder, app);
      return step.act!();
    },
  };
}

function inactiveStep(
  ctx: Context,
  preview: Preview,
  live: readonly Deployment[],
  pull: number,
  why: string,
  what: string,
): Step {
  return {
    piece: 'previews',
    does: `Mark ${live.length === 1 ? 'the Deployment' : `${live.length} Deployments`} of #${pull}'s preview in ${preview.environment} inactive, ${why}`,
    call: onRecord(
      ctx,
      `gh api repos/${ctx.repository ?? '<repository>'}/deployments/${live[0]!.id}/statuses`,
      live.map((each) => `Deployment ${each.id}`).join(', '),
    ),
    act: () => {
      for (const each of live)
        ctx.record.setDeploymentState(each.id, 'inactive', `#${pull}'s preview, ${what}`);
      return undefined;
    },
  };
}

export const livePreviews = (ctx: Context, preview: Preview): Deployment[] =>
  ctx.record
    .deployments(preview.environment)
    .filter((each) => each.task === PREVIEW_TASK && each.state === 'success');

export function downSteps(ctx: Context, preview: Preview, apps: Apps, pull: number): Step[] {
  const { app } = preview;
  const gone = apps.known && !apps.names.has(app);
  const steps: Step[] = [
    flyStep(
      ctx,
      `Take down ${app}, #${pull}'s preview, with its machines`,
      ['apps', 'destroy', app, '--yes'],
      gone ? { skip: `${app} isn't there` } : apps.known ? {} : { note: `${UNKNOWN} there.` },
    ),
  ];
  const live = livePreviews(ctx, preview);
  if (live.length > 0) steps.push(inactiveStep(ctx, preview, live, pull, 'as the app is gone', 'taken down'));
  return steps;
}
