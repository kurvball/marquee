import type { NpmUnit, Ring } from '../config/types.ts';
import { type Context, distTagFor, onRecord, packageName, versionNow } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import { flowBackRefusals } from '../pieces/flowback.ts';
import { GitHubRecord } from '../record/github.ts';
import { environmentOf, firstHotfixRing, lastRing, lineOf, liveIn, productionOf } from '../rings.ts';
import { formatVersion, tagFor, versionOfTag } from '../semver.ts';

export function ringNamed(ctx: Context, name: string): Ring {
  const ring = ctx.config.rings.find((each) => each.name === name);
  if (!ring) {
    const known = ctx.config.rings.map((each) => `\`${each.name}\``).join(', ');
    throw new MarqueeError('usage', `There is no ring \`${name}\`. The rings are ${known}.`);
  }
  return ring;
}

export function actorOf(ctx: Context): string | null {
  if (ctx.env.GITHUB_ACTOR) return ctx.env.GITHUB_ACTOR;
  if (!(ctx.record instanceof GitHubRecord)) return null;
  const ran = ctx.run('gh', ['api', 'user', '--jq', '.login']);
  return ran.status === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : null;
}

function approvalRefusals(ctx: Context, ring: Ring): { refusals: Refusal[]; says: string | null } {
  if (ring.approvers.length === 0) return { refusals: [], says: null };
  const actor = actorOf(ctx);
  const list = ring.approvers.map((login) => `@${login}`).join(', ');
  if (actor === null) return { refusals: [], says: `Approval: one of ${list}; checked when this runs.` };
  if (ring.approvers.some((login) => login.toLowerCase() === actor.toLowerCase())) {
    return { refusals: [], says: `Approval: @${actor}, one of ${list}.` };
  }
  return {
    refusals: [{ gate: 'approval', says: `@${actor} isn't one of ${ring.name}'s approvers (${list}).` }],
    says: null,
  };
}

function orderRefusals(ctx: Context, ring: Ring, tag: string, line: string): Refusal[] {
  const fromLine = line !== ctx.config.lines.main;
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
  return there?.ref === tag
    ? []
    : [{ gate: 'after', says: `${tag} isn't running in ${before.name}, which ${ring.name} comes after.` }];
}

export function tarballOf(ctx: Context, unit: NpmUnit, tag: string): string {
  const name = packageName(ctx, unit.dir).replace(/^@/, '').replace('/', '-');
  return `${name}-${formatVersion(versionOfTag(ctx.config.tag, tag) ?? versionNow(ctx.config))}.tgz`;
}

function unitSteps(ctx: Context, ring: Ring, tag: string, line: string): Step[] {
  if (ring !== lastRing(ctx.config)) return [];
  const steps: Step[] = [];
  const main = line === ctx.config.lines.main;
  for (const unit of ctx.config.units) {
    if (unit.kind === 'npm') {
      const distTag = distTagFor(ctx.config, line, versionOfTag(ctx.config.tag, tag)?.major ?? 0);
      const on = ctx.env.NPM_PUBLISH === 'true';
      steps.push({
        piece: 'npm',
        does: `Publish ${tag}'s tarball to npm under the dist-tag ${distTag}`,
        run: ['npm', 'publish', tarballOf(ctx, unit, tag), '--tag', distTag, '--access', 'public'],
        ...(on ? { note: 'NPM_PUBLISH is on.' } : { skip: 'the NPM_PUBLISH switch is off' }),
      });
    }
    if (unit.kind === 'pages' && main) {
      const on = ctx.env.DOCS_PAGES === 'true';
      steps.push({
        piece: 'docs',
        does: `Deploy the docs built at ${tag} to GitHub Pages${unit.domain ? ` at ${unit.domain}` : ''}`,
        call: 'the docs workflow: upload-pages-artifact, then deploy-pages',
        ...(on ? { note: 'DOCS_PAGES is on.' } : { skip: 'the DOCS_PAGES switch is off' }),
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

export function promotionPlan(ctx: Context, ringName: string, release?: string): Plan {
  const ring = ringNamed(ctx, ringName);
  if (ring.servers !== null || ring.database !== null || ring.desktop !== null) {
    throw new MarqueeError(
      'usage',
      `Ring \`${ring.name}\` moves servers, a database or desktop channels, which Marquee plans from 0.4.0.`,
    );
  }
  const tag = release ?? tagFor(ctx.config.tag, formatVersion(versionNow(ctx.config)));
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
  const approval = approvalRefusals(ctx, ring);
  refusals.push(...approval.refusals);
  if (approval.says) says.push(approval.says);
  const facts = {
    ring: ring.name,
    environment,
    release: tag,
    line,
    running: live?.ref ?? null,
    production: production.tag,
  };
  if (live?.ref === tag && refusals.length === 0) {
    return {
      command: 'plan',
      says: [...says, `${tag} already runs in ${environment}.`],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const repository = ctx.repository ?? '<repository>';
  const steps: Step[] = [
    ...unitSteps(ctx, ring, tag, line),
    {
      piece: 'record',
      does: `Record ${tag} in ${environment}`,
      call: onRecord(
        ctx,
        `POST repos/${repository}/deployments (environment ${environment}, ref ${tag}, task marquee:promote), then its status: success`,
        `a Deployment of ${tag} to ${environment}, then its status: success`,
      ),
    },
  ];
  return { command: 'plan', says, facts, refusals, steps };
}
