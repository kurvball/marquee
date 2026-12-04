import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { DesktopUnit } from '../config/types.ts';
import { type Context, distTagFor, onRecord, packageName } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import type { Deployment } from '../record/types.ts';
import { channelFile, offered, pause } from '../pieces/feed.ts';
import { PLAN_MODE, planModeRefusals, rollbackServerSteps } from '../pieces/servers.ts';
import { isObject, parseJson } from '../json.ts';
import { environmentOf, isRelease, lastRing, lineOf } from '../rings.ts';
import { compareVersions, parseVersion, versionOfTag } from '../semver.ts';
import { actorOf, approvalRefusals, manifestOfRelease, ringNamed } from './plan.ts';
import { desktopVersionOf } from './promote-desktop.ts';

function tauriOffers(path: string, store: unknown, channel: string, version: string): boolean {
  const file = join(path, channel, 'latest.json');
  if (store !== 'dir' || !existsSync(file)) return true;
  const parsed = parseJson(readFileSync(file, 'utf8'));
  return parsed.ok && isObject(parsed.value) && parsed.value.version === version;
}

export function rollbackPlan(ctx: Context, ringName: string, acting = false): Plan {
  const ring = ringNamed(ctx, ringName);
  const environment = environmentOf(ctx.config, ring, ctx.config.lines.main);
  const history = ctx.record.deployments(environment).filter((each) => isRelease(ctx, each));
  const current = history.find((each) => each.state === 'success') ?? null;
  if (current === null)
    throw new MarqueeError(
      'refused',
      `${environment} runs nothing Marquee recorded, so there is nothing to roll back.`,
    );
  const keyOf = (each: Deployment): string =>
    `${each.ref} ${isObject(each.payload.input) ? String((each.payload.input as { commit?: unknown }).commit) : ''}`;
  const left = new Set<string>();
  if (current.task === 'marquee:rollback' && typeof current.payload.from === 'string')
    left.add(current.payload.from);
  let previous: Deployment | null = null;
  for (const each of history.slice(history.indexOf(current) + 1)) {
    if (
      keyOf(each) !== keyOf(current) &&
      !left.has(each.ref) &&
      (each.state === 'success' || each.state === 'inactive')
    ) {
      previous = each;
      break;
    }
    if (each.task === 'marquee:rollback' && typeof each.payload.from === 'string')
      left.add(each.payload.from);
  }
  const says = [
    `Marquee reads ${ctx.record.where}.`,
    `${environment} runs ${current.ref} (Deployment ${current.id}).`,
  ];
  const facts = {
    ring: ring.name,
    environment,
    release: previous?.ref ?? current.ref,
    running: current.ref,
    line: lineOf(ctx, current.ref),
  };
  if (previous === null) {
    return {
      command: 'rollback',
      says: [...says, `No earlier release ran in ${environment}: there is nothing to roll back to.`],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const inputOf = (each: Deployment): string | null =>
    isObject(each.payload.input) && typeof (each.payload.input as { commit?: unknown }).commit === 'string'
      ? ((each.payload.input as { commit: string }).commit as string)
      : null;
  says.push(
    previous.ref === current.ref
      ? `It keeps ${current.ref}, and goes back to the input it ran with before, at ${(inputOf(previous) ?? 'none').slice(0, 12)}.`
      : `It goes back to ${previous.ref}, which ran there before.`,
  );
  const refusals: Refusal[] = [];
  const approval = approvalRefusals(ctx, ring, acting);
  refusals.push(...approval.refusals);
  if (approval.says) says.push(approval.says);
  const now = manifestOfRelease(ctx, current.ref);
  const then = manifestOfRelease(ctx, previous.ref);
  if (ctx.config.units.some((unit) => unit.kind === 'migrations') && (now === null || then === null)) {
    refusals.push({
      gate: 'migrations',
      says: `${now === null ? current.ref : previous.ref} has no manifest.json, so Marquee can't tell which migrations lie between them: ship a fix forward instead.`,
    });
  }
  if (now !== null && then !== null) {
    const had = new Set(then.migrations.map((each) => each.name));
    for (const migration of now.migrations.filter((each) => !had.has(each.name) && each.kind !== 'expand')) {
      refusals.push({
        gate: 'migrations',
        says: `${current.ref} applied ${migration.name}, which ${migration.kind === 'contract' ? 'contracts' : "isn't declared expand"}, so ${previous.ref} may not run on today's schema: ship a fix forward instead.`,
      });
    }
  }
  const steps: Step[] = [];
  if (ring.servers !== null) {
    const target = ctx.config.targets.find((each) => each.name === ring.servers)!;
    const recorded = isObject(previous.payload.revisions)
      ? (previous.payload.revisions as Record<string, string>)
      : null;
    const back = rollbackServerSteps(ring, target, recorded, previous.ref);
    steps.push(...back.steps);
    refusals.push(...back.refusals);
  }
  if (ring.database !== null)
    says.push(
      `${ring.name}'s database stays as it is: data never goes back, and every migration since ${previous.ref} only expanded.`,
    );
  const sameRelease = previous.ref === current.ref;
  if (ring.desktop !== null && !sameRelease) {
    const desktop = ring.desktop;
    const unit = ctx.config.units.find(
      (each): each is DesktopUnit =>
        each.name === desktop.unit && (each.kind === 'electron' || each.kind === 'tauri'),
    )!;
    const feed = ctx.config.targets.find((each) => each.name === desktop.feed)!;
    const path = `${ctx.config.root}/${String(feed.options.path)}`;
    const minimum = then?.desktopMinimum ?? null;
    const bad = now === null ? null : (desktopVersionOf(ctx, now, unit.name)?.version ?? null);
    if (feed.adapter === 'tauri-feed' && bad !== null)
      for (const channel of desktop.channels.filter((each) =>
        tauriOffers(path, feed.options.store, each, bad),
      ))
        steps.push({
          piece: 'desktop',
          does: `Pause ${channel} in the Tauri feed: nobody new updates to ${bad}, and the fix ships forward`,
          call: `${relative(ctx.config.root, path)}/${channel}/latest.json`,
          note: `The Tauri feed is ${PLAN_MODE}.`,
          act: () => {
            throw new Error(`The Tauri feed is ${PLAN_MODE}.`);
          },
        });
    for (const channel of feed.adapter === 'tauri-feed' ? [] : desktop.channels) {
      for (const target of unit.targets) {
        const version = offered(path, channel, target);
        if (
          version !== null &&
          minimum !== null &&
          compareVersions(parseVersion(version)!, parseVersion(minimum)!) < 0
        ) {
          refusals.push({
            gate: 'range',
            says: `${channel} offers ${unit.name} ${version} on ${target}, which ${previous.ref}'s servers don't accept (they need ${minimum} or later): ship a fix forward instead.`,
          });
        }
        if (version === null || version !== bad) continue;
        steps.push({
          piece: 'desktop',
          does: `Pause ${channel} on ${target}: nobody new updates to ${version}; installed copies stay, and the fix ships forward`,
          call: `${relative(ctx.config.root, path)}/${channelFile(channel, target)}: stagingPercentage 0`,
          act: () => {
            pause(path, channel, target);
            return undefined;
          },
        });
      }
    }
  }
  const npm = ctx.config.units.find((unit) => unit.kind === 'npm');
  if (
    npm &&
    ctx.config.implicitRing &&
    !sameRelease &&
    ctx.env.NPM_PUBLISH === 'true' &&
    !ctx.env.NODE_AUTH_TOKEN
  )
    refusals.push({
      gate: 'npm',
      says: 'NPM_PUBLISH is on, and moving a dist-tag needs a token in NODE_AUTH_TOKEN: trusted publishing covers only publishing.',
    });
  if (npm && ctx.config.implicitRing && !sameRelease) {
    const version = versionOfTag(ctx.config.tag, previous.ref);
    const distTag = distTagFor(ctx.config, lineOf(ctx, previous.ref));
    const spec = `${packageName(ctx)}@${version ? `${version.major}.${version.minor}.${version.patch}` : previous.ref}`;
    const argv = ['npm', 'dist-tag', 'add', spec, distTag];
    steps.push({
      piece: 'npm',
      does: `Point npm's ${distTag} back at ${spec}`,
      run: argv,
      ...(ctx.env.NPM_PUBLISH === 'true' ? {} : { skip: 'the NPM_PUBLISH switch is off' }),
      act: () => {
        const ran = ctx.run(argv[0]!, argv.slice(1), { cwd: ctx.config.root });
        if (ran.status !== 0) throw new Error(`npm dist-tag failed: ${`${ran.stderr}${ran.stdout}`.trim()}`);
        return undefined;
      },
    });
  }
  steps.push({
    piece: 'record',
    does: `Record ${previous.ref} in ${environment}, as a rollback from ${current.ref}`,
    call: onRecord(
      ctx,
      `POST repos/${ctx.repository ?? '<repository>'}/deployments (environment ${environment}, ref ${previous.ref}, task marquee:rollback), then its status: success`,
      `a rollback Deployment of ${previous.ref} to ${environment}`,
    ),
    act: () => {
      const made = ctx.record.createDeployment({
        environment,
        ref: previous.ref,
        task: 'marquee:rollback',
        payload: {
          ...previous.payload,
          ...('migrations' in current.payload ? { migrations: current.payload.migrations } : {}),
          ...('environment' in current.payload ? { environment: current.payload.environment } : {}),
          ...('migrationsUnit' in current.payload ? { migrationsUnit: current.payload.migrationsUnit } : {}),
          release: previous.ref,
          from: current.ref,
          approver: actorOf(ctx),
        },
        description: `${previous.ref} back in ${ring.name}, from ${current.ref}`,
        production: ring === lastRing(ctx.config),
      });
      ctx.record.setDeploymentState(made.id, 'success', `${previous.ref} runs in ${ring.name} again.`);
      return `Deployment ${made.id}.`;
    },
  });
  refusals.push(...planModeRefusals(steps, acting));
  return { command: 'rollback', says, facts, refusals, steps };
}
