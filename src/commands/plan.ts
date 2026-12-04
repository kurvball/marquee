import type { Ring, Target } from '../config/types.ts';
import { isObject, parseJson, sha256 } from '../json.ts';
import { gatesAt, runGate } from '../pieces/gates.ts';
import { npmAuthOf, onNpm, privateRefusals, publishSteps, tarballOf } from '../pieces/npm.ts';
import { workFolder } from '../pieces/units.ts';
import { desktopSteps } from './promote-desktop.ts';
import {
  cloudRunOf,
  planModeRefusals,
  databaseSteps,
  environmentSteps,
  imageOf,
  revisionSuffix,
  serverSteps,
} from '../pieces/servers.ts';
import type { Migration } from '../pieces/migrations.ts';
import { type Context, distTagFor, onRecord, packageName, versionNow } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import type { Deployment } from '../record/types.ts';
import { flowBackRefusals } from '../pieces/flowback.ts';
import { GitHubRecord } from '../record/github.ts';
import {
  environmentOf,
  firstHotfixRing,
  lastRing,
  lineBranches,
  lineOf,
  liveIn,
  openLines,
  productionOf,
  versionTags,
} from '../rings.ts';
import { compareVersions, formatVersion, parseVersion, tagFor, versionOfTag } from '../semver.ts';

export function ringNamed(ctx: Context, name: string): Ring {
  const ring = ctx.config.rings.find((each) => each.name === name);
  if (!ring) {
    const known = ctx.config.rings.map((each) => `\`${each.name}\``).join(', ');
    throw new MarqueeError('usage', `There is no ring \`${name}\`. The rings are ${known}.`);
  }
  return ring;
}

export function actorOf(ctx: Context): string | null {
  const named = ctx.env.GITHUB_TRIGGERING_ACTOR || ctx.env.GITHUB_ACTOR;
  if (named) return named;
  if (!(ctx.record instanceof GitHubRecord)) return null;
  const ran = ctx.run('gh', ['api', 'user', '--jq', '.login']);
  return ran.status === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : null;
}

export function approvalRefusals(
  ctx: Context,
  ring: Ring,
  acting: boolean,
): { refusals: Refusal[]; says: string | null } {
  if (ring.approvers.length === 0) return { refusals: [], says: null };
  const actor = actorOf(ctx);
  const list = ring.approvers.map((login) => `@${login}`).join(', ');
  if (actor === null && !acting)
    return { refusals: [], says: `Approval: one of ${list}, checked when this runs.` };
  if (actor === null) {
    return {
      refusals: [
        {
          gate: 'approval',
          says: `Nobody Marquee can name runs this, and ${ring.name} takes only ${list}: run it where GITHUB_ACTOR or your gh login says who you are.`,
        },
      ],
      says: null,
    };
  }
  if (ring.approvers.some((login) => login.toLowerCase() === actor.toLowerCase())) {
    return { refusals: [], says: `Approval: @${actor}, one of ${list}.` };
  }
  return {
    refusals: [{ gate: 'approval', says: `@${actor} isn't one of ${ring.name}'s approvers (${list}).` }],
    says: null,
  };
}

function newerElsewhere(ctx: Context, running: Deployment | null, tag: string, line: string): boolean {
  if (running === null || running.ref === tag || lineOf(ctx, running.ref) === line) return false;
  const there = versionOfTag(ctx.config.tag, running.ref);
  const mine = versionOfTag(ctx.config.tag, tag);
  return there !== null && mine !== null && compareVersions(there, mine) > 0;
}

function orderRefusals(ctx: Context, ring: Ring, tag: string, line: string): Refusal[] {
  const fromLine = line !== ctx.config.lines.main;
  const here = liveIn(ctx, environmentOf(ctx.config, ring, line));
  const running = here === null ? null : versionOfTag(ctx.config.tag, here.ref);
  const mine = versionOfTag(ctx.config.tag, tag);
  if (here !== null && running !== null && mine !== null && compareVersions(running, mine) > 0) {
    return [
      {
        gate: 'after',
        says: newerElsewhere(ctx, here, tag, line)
          ? `${ring.name} runs ${here.ref}, newer than ${tag} from ${line}: a line's release never replaces a newer one.`
          : `${ring.name} runs ${here.ref}, newer than ${tag}: going back is a rollback, with marquee rollback ${ring.name}.`,
      },
    ];
  }
  if (here?.ref === tag) return [];
  const hotfix = fromLine ? firstHotfixRing(ctx.config) : null;
  if (hotfix !== null) {
    const at = ctx.config.rings.indexOf(ring);
    const entry = ctx.config.rings.indexOf(hotfix);
    if (at < entry) {
      return [
        {
          gate: 'after',
          says: `${tag} is from ${line}, so it skips ${ring.name}: it enters ${hotfix.name} first.`,
        },
      ];
    }
    if (at === entry) return [];
  }
  if (ring.after === null) return [];
  const before = ringNamed(ctx, ring.after);
  const there = liveIn(ctx, environmentOf(ctx.config, before, line));
  if (there?.ref === tag || (fromLine && newerElsewhere(ctx, there, tag, line))) return [];
  return [{ gate: 'after', says: `${tag} isn't running in ${before.name}, which ${ring.name} comes after.` }];
}

function unitSteps(ctx: Context, ring: Ring, tag: string, line: string, refusals: Refusal[]): Step[] {
  if (ring !== lastRing(ctx.config)) return [];
  const steps: Step[] = [];
  const main = line === ctx.config.lines.main;
  for (const unit of ctx.config.units) {
    if (unit.kind === 'npm') {
      const distTag = distTagFor(ctx.config, line);
      if (ctx.env.NPM_PUBLISH !== 'true' || ctx.config.implicitRing) {
        steps.push({
          piece: 'npm',
          does: `Publish ${tag}'s tarball to npm under the dist-tag ${distTag}`,
          run: ['npm', 'publish', tarballOf(ctx, unit, tag), '--tag', distTag, '--access', 'public'],
          skip:
            ctx.env.NPM_PUBLISH !== 'true'
              ? 'the NPM_PUBLISH switch is off'
              : 'marquee release publishes it, in a project with no rings',
        });
        continue;
      }
      const version = formatVersion(versionOfTag(ctx.config.tag, tag)!);
      if (onNpm(ctx, packageName(ctx, unit.dir), version)) {
        steps.push({
          piece: 'npm',
          does: `Publish ${tag}'s tarball to npm under the dist-tag ${distTag}`,
          skip: `npm already holds ${packageName(ctx, unit.dir)}@${version}`,
        });
        continue;
      }
      const auth = npmAuthOf(ctx);
      if ('refusal' in auth) refusals.push(auth.refusal);
      refusals.push(...privateRefusals(ctx, unit));
      steps.push(
        ...publishSteps(ctx, {
          unit,
          tag,
          distTag,
          out: workFolder(ctx, tag),
          download: true,
          says: 'says' in auth ? auth.says : null,
        }),
      );
    }
    if (unit.kind === 'pages' && main) {
      const on = ctx.env.DOCS_PAGES === 'true';
      steps.push({
        piece: 'docs',
        does: `Deploy the docs built at ${tag} to GitHub Pages${unit.domain ? ` at ${unit.domain}` : ''}`,
        call: 'the docs workflow: upload-pages-artifact, then deploy-pages',
        skip: on
          ? `marquee-docs.yml deploys them: call it with ref ${tag} after this promotion`
          : 'the DOCS_PAGES switch is off',
      });
    }
  }
  return steps;
}

function productionSays(ctx: Context, named: string): string {
  const production = productionOf(ctx);
  if (production.tag === null) return `${named} runs nothing yet.`;
  if (production.source === 'deployment') return `${named} runs ${production.tag}.`;
  const from =
    production.source === 'release' ? 'the newest Release on main' : 'the highest version tag on main';
  return `${named} runs ${production.tag} (read from ${from}: no Deployment records it).`;
}

export interface ManifestFile {
  readonly release: string;
  readonly version: string;
  readonly built: readonly {
    unit: string;
    kind: string;
    artifacts: readonly { name: string; sha256: string }[];
  }[];
  readonly kept: readonly { unit: string; kind: string; from: string }[];
  readonly migrations: readonly Migration[];
  readonly desktopMinimum: string | null;
}

export function manifestOfRelease(ctx: Context, tag: string): ManifestFile | null {
  const text = ctx.record.asset(tag, 'manifest.json');
  const parsed = text === null ? null : parseJson(text);
  return parsed?.ok && isObject(parsed.value) ? (parsed.value as unknown as ManifestFile) : null;
}

export const atLeast = (version: string | null, needs: string): boolean => {
  const a = version === null ? null : parseVersion(version.replace(/^[^\d]*/, ''));
  const b = parseVersion(needs);
  return a !== null && b !== null && compareVersions(a, b) >= 0;
};

export function migrationRefusals(
  ctx: Context,
  manifest: ManifestFile,
  applied: readonly string[] | null,
): Refusal[] {
  if (applied === null) return [];
  const refusals: Refusal[] = [];
  const running = ctx.config.rings.flatMap((ring) =>
    [ctx.config.lines.main, ...lineBranches(ctx).map((each) => each.name)].flatMap((line) => {
      const live = liveIn(ctx, environmentOf(ctx.config, ring, line));
      return live ? [{ where: environmentOf(ctx.config, ring, line), tag: live.ref }] : [];
    }),
  );
  const lines = openLines(ctx).map((line) => ({ where: line.name, tag: line.latest }));
  for (const migration of manifest.migrations.filter((each) => !applied.includes(each.name))) {
    if (migration.kind === 'unknown') {
      refusals.push({
        gate: 'migrations',
        says: `${migration.name} isn't declared expand or contract, and ${migration.why}: declare its kind in marquee.yaml or a "-- marquee:" header.`,
      });
    } else if (migration.kind === 'contract') {
      if (migration.needs === null) {
        refusals.push({
          gate: 'migrations',
          says: `${migration.name} contracts, and says no oldest release it is safe with: give it \`needs\`.`,
        });
        continue;
      }
      for (const each of [...running, ...lines]) {
        const tag = each.tag;
        const version = tag === null ? null : versionOfTag(ctx.config.tag, tag);
        if (tag !== null && version !== null && !atLeast(formatVersion(version), migration.needs)) {
          refusals.push({
            gate: 'migrations',
            says: `${migration.name} contracts, and ${each.where} still runs ${tag}, older than ${migration.needs}, which it needs.`,
          });
        }
      }
    }
  }
  return [...new Map(refusals.map((each) => [each.says, each])).values()];
}

function isNewest(ctx: Context, tag: string): boolean {
  const mine = versionOfTag(ctx.config.tag, tag)!;
  if (mine.pre.length > 0) return false;
  return ctx.record
    .releases()
    .filter((release) => !release.draft && !release.prerelease && release.tag !== tag)
    .map((release) => versionOfTag(ctx.config.tag, release.tag))
    .every((other) => other === null || compareVersions(other, mine) <= 0);
}

const recorded = (names: unknown): readonly string[] | null =>
  Array.isArray(names) && names.length > 0 ? (names as string[]) : null;

function appliedBefore(ctx: Context, live: Deployment | null, tag: string): readonly string[] | null {
  const ran = live?.payload.migrations;
  if (Array.isArray(ran) && (ran.length > 0 || live!.payload.migrationsUnit === true)) return ran as string[];
  const mine = versionOfTag(ctx.config.tag, tag)!;
  const before = versionTags(ctx, tag).find((each) => compareVersions(each.version, mine) < 0)?.tag ?? null;
  const manifest = before === null ? null : manifestOfRelease(ctx, before);
  return manifest === null ? null : recorded(manifest.migrations.map((each) => each.name));
}

export interface PromoteOptions {
  readonly release?: string;
  readonly rollout?: number | null;
  readonly command?: 'plan' | 'promote';
  readonly inputCommit?: string | null;
  readonly acting?: boolean;
}

interface Input {
  readonly path: string;
  readonly commit: string;
  readonly from: string;
}

function inputOf(
  ctx: Context,
  ring: Ring,
  line: string,
  live: Deployment | null,
  given: string | null,
): { input: Input | null; refusal: Refusal | null } {
  if (ring.input === null) {
    return given === null
      ? { input: null, refusal: null }
      : {
          input: null,
          refusal: {
            gate: 'input',
            says: `${ring.name} names no input, so --input-commit has nothing to pick.`,
          },
        };
  }
  const path = ring.input;
  if (given !== null) {
    const ran = ctx.run('git', ['rev-parse', '-q', '--verify', `${given}^{commit}`], { cwd: ctx.git.root });
    if (ran.status !== 0)
      return { input: null, refusal: { gate: 'input', says: `${given} isn't a commit in this clone.` } };
    const commit = ran.stdout.trim();
    return ctx.git.ok(['cat-file', '-e', `${commit}:${path}`])
      ? { input: { path, commit, from: 'as given' }, refusal: null }
      : { input: null, refusal: { gate: 'input', says: `${commit.slice(0, 12)} holds no ${path}.` } };
  }
  const ranWith = isObject(live?.payload.input)
    ? (live.payload.input as { commit?: unknown }).commit
    : undefined;
  if (line !== ctx.config.lines.main) {
    return typeof ranWith === 'string'
      ? {
          input: { path, commit: ranWith, from: `the one ${live!.ref}'s Deployment recorded` },
          refusal: null,
        }
      : {
          input: null,
          refusal: {
            gate: 'input',
            says: `${line}'s release takes the ${path} ${ring.name} runs with, and no Deployment there recorded one: give it with --input-commit.`,
          },
        };
  }
  const main = ctx.git.mainRef(ctx.config.lines.main);
  const newest = main === null ? '' : ctx.git.out(['log', '-1', '--format=%H', main, '--', path]);
  return newest
    ? { input: { path, commit: newest, from: `the newest on ${ctx.config.lines.main}` }, refusal: null }
    : {
        input: null,
        refusal: { gate: 'input', says: `No commit on ${ctx.config.lines.main} holds ${path}.` },
      };
}

function environmentNames(ctx: Context, target: Target, live: Deployment | null, tag: string): string[] {
  if (typeof target.options.environment !== 'string') return [];
  const folder = target.options.environment.replace(/\/+$/, '');
  const ran = ctx.run('git', ['ls-tree', '--name-only', `${tag}:./${folder}`], { cwd: ctx.config.root });
  if (ran.status !== 0) return [];
  const done = new Set(
    Array.isArray(live?.payload.environment) ? (live.payload.environment as string[]) : [],
  );
  return ran.stdout
    .split('\n')
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => name.replace(/\.sql$/, ''))
    .filter((name) => !done.has(name));
}

export function promotionPlan(ctx: Context, ringName: string, options: PromoteOptions | string = {}): Plan {
  const settings: PromoteOptions = typeof options === 'string' ? { release: options } : options;
  const command = settings.command ?? 'plan';
  const ring = ringNamed(ctx, ringName);
  const tag = settings.release ?? tagFor(ctx.config.tag, formatVersion(versionNow(ctx.config)));
  if (!versionOfTag(ctx.config.tag, tag)) {
    throw new MarqueeError('usage', `${tag} isn't a release tag: tags here look like ${ctx.config.tag}.`);
  }
  const line = lineOf(ctx, tag);
  const environment = environmentOf(ctx.config, ring, line);
  const live = liveIn(ctx, environment);
  const production = productionOf(ctx);
  const named = environment === ring.name ? ring.name : `${ring.name} (${environment})`;
  const last = ring === lastRing(ctx.config) && environment === production.environment;
  const says = [
    `Marquee reads ${ctx.record.where}.`,
    last
      ? productionSays(ctx, named)
      : `${named} runs ${live?.ref ?? 'nothing yet'}; production runs ${production.tag ?? 'nothing yet'}.`,
    `The release: ${tag}, from ${line}.`,
  ];
  const refusals: Refusal[] = [];
  if (!ctx.git.exists(tag))
    refusals.push({ gate: 'release', says: `${tag} isn't tagged yet: a release makes it first.` });
  refusals.push(...orderRefusals(ctx, ring, tag, line));
  if (ctx.git.exists(tag)) refusals.push(...flowBackRefusals(ctx, tag, line));
  const approval = approvalRefusals(ctx, ring, settings.acting ?? false);
  refusals.push(...approval.refusals);
  if (approval.says) says.push(approval.says);
  const input = inputOf(ctx, ring, line, live, settings.inputCommit ?? null);
  const facts = {
    ring: ring.name,
    environment,
    release: tag,
    line,
    running: live?.ref ?? null,
    production: production.tag,
    ...(input.input !== null ? { input: { path: input.input.path, commit: input.input.commit } } : {}),
  };
  if (input.refusal !== null) refusals.push(input.refusal);
  if (input.input !== null)
    says.push(`Its input: ${input.input.path} at ${input.input.commit.slice(0, 12)}, ${input.input.from}.`);
  const sameInput =
    input.input === null ||
    (isObject(live?.payload.input) &&
      (live.payload.input as { commit?: unknown }).commit === input.input.commit);
  const needsManifest =
    ring.desktop !== null ||
    ring.servers !== null ||
    ctx.config.units.some((unit) => unit.kind === 'migrations');
  const manifest = needsManifest ? manifestOfRelease(ctx, tag) : null;
  if (needsManifest && manifest === null) {
    refusals.push({
      gate: 'release',
      says: `${tag}'s Release has no manifest.json: release it with marquee release first.`,
    });
  }
  const desktop =
    ring.desktop !== null && manifest !== null
      ? desktopSteps(ctx, ring, manifest, settings.rollout ?? null)
      : { steps: [], refusals: [], says: [], channels: {} };
  says.push(...desktop.says);
  const database =
    ring.database === null ? null : ctx.config.targets.find((each) => each.name === ring.database)!;
  const environmentApplied = database === null ? [] : environmentNames(ctx, database, live, tag);
  if (
    live?.ref === tag &&
    sameInput &&
    environmentApplied.length === 0 &&
    desktop.steps.length === 0 &&
    refusals.length === 0 &&
    desktop.refusals.length === 0
  ) {
    return {
      command,
      says: [
        ...says,
        `${tag} already runs in ${environment}${ring.desktop === null ? '' : ', and its channels offer it as asked'}.`,
      ],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const applied = manifest === null ? null : appliedBefore(ctx, live, tag);
  if (manifest !== null && applied === null && manifest.migrations.length > 0)
    says.push(
      `No earlier release here recorded its migrations, so ${tag}'s count as applied: Marquee checks the ones after them.`,
    );
  if (manifest !== null) refusals.push(...migrationRefusals(ctx, manifest, applied));
  const gates = gatesAt(ctx, 'ring', ring.name).filter(
    (gate) => ring.gates.includes(gate.name) || gate.rings?.includes(ring.name),
  );
  const values = {
    base: live?.ref ?? '',
    head: tag,
    tag,
    version: formatVersion(versionOfTag(ctx.config.tag, tag)!),
    line,
    ring: ring.name,
    production: production.tag ?? '',
  };
  const steps: Step[] = gates.map((gate) => ({
    piece: 'gate',
    does: `Run the gate ${gate.name}`,
    shell: gate.run,
    act: () => {
      const verdict = runGate(ctx, gate, values);
      if (!verdict.ok) throw new Error(`the gate ${gate.name} refused: ${verdict.says}`);
      return verdict.says;
    },
  }));
  const pending =
    manifest === null || applied === null
      ? []
      : manifest.migrations.filter((each) => !applied.includes(each.name));
  if (database !== null) {
    steps.push(
      ...databaseSteps(
        database,
        ring.name,
        pending.filter((each) => each.kind === 'expand').map((each) => each.name),
        'before',
      ),
    );
  }
  let revisions: Record<string, string> = {};
  if (ring.servers !== null && manifest !== null) {
    const target = ctx.config.targets.find((each) => each.name === ring.servers)!;
    const images = Object.keys(cloudRunOf(target).services).flatMap((unit) => {
      const image = imageOf((each) => manifestOfRelease(ctx, each), manifest, unit);
      return image === null ? [] : [image];
    });
    const deployed = new Set(
      ctx.record
        .deployments(environment)
        .filter((each) => each.state === 'success' || each.state === 'inactive')
        .flatMap((each) => (isObject(each.payload.revisions) ? Object.values(each.payload.revisions) : []))
        .filter((each): each is string => typeof each === 'string'),
    );
    const servers = serverSteps(ring, target, images, {
      tag,
      suffix: revisionSuffix(tag, input.input?.commit ?? null),
      input: input.input,
      deployed,
    });
    steps.push(...servers.steps);
    refusals.push(...servers.refusals);
    revisions = servers.revisions;
  }
  if (database !== null) {
    steps.push(
      ...databaseSteps(
        database,
        ring.name,
        pending.filter((each) => each.kind === 'contract').map((each) => each.name),
        'after',
      ),
      ...environmentSteps(database, ring.name, environmentApplied),
    );
  }
  steps.push(...desktop.steps);
  refusals.push(...desktop.refusals);
  refusals.push(...planModeRefusals(steps, settings.acting ?? false));
  const channels = desktop.channels;
  steps.push(...unitSteps(ctx, ring, tag, line, refusals));
  const release = ctx.record.release(tag);
  if (last && !ctx.config.implicitRing && release?.draft) {
    const latest = isNewest(ctx, tag);
    steps.push({
      piece: 'record',
      does: `Publish the GitHub Release ${tag}${latest ? ', marked latest' : ''}`,
      call: onRecord(ctx, `gh release edit ${tag} --draft=false --latest=${latest}`, `${tag} published`),
      act: () => {
        ctx.record.publishRelease(tag, latest);
        return undefined;
      },
    });
  }
  const repository = ctx.repository ?? '<repository>';
  const migrations = manifest?.migrations.map((each) => each.name) ?? [];
  steps.push({
    piece: 'record',
    does: `Record ${tag} in ${environment}`,
    call: onRecord(
      ctx,
      `POST repos/${repository}/deployments (environment ${environment}, ref ${tag}, task marquee:promote), then its status: success`,
      `a Deployment of ${tag} to ${environment}, then its status: success`,
    ),
    act: () => {
      const text = ctx.record.asset(tag, 'manifest.json');
      const made = ctx.record.createDeployment({
        environment,
        ref: tag,
        task: 'marquee:promote',
        payload: {
          release: tag,
          line,
          manifest: text === null ? null : sha256(text),
          approver: actorOf(ctx),
          channels,
          ...(ctx.config.units.some((unit) => unit.kind === 'migrations')
            ? { migrations, migrationsUnit: true }
            : {}),
          ...(settings.rollout != null ? { rollout: settings.rollout } : {}),
          ...(Object.keys(revisions).length > 0 ? { revisions } : {}),
          ...(input.input !== null ? { input: { path: input.input.path, commit: input.input.commit } } : {}),
          ...(database !== null
            ? {
                environment: [
                  ...(Array.isArray(live?.payload.environment) ? (live.payload.environment as string[]) : []),
                  ...environmentApplied,
                ],
              }
            : {}),
        },
        description: `${tag} into ${ring.name}`,
        production: last,
      });
      ctx.record.setDeploymentState(made.id, 'success', `${tag} runs in ${ring.name}.`);
      return `Deployment ${made.id}.`;
    },
  });
  return { command, says, facts, refusals, steps };
}
