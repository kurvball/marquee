import type { Ring } from '../config/types.ts';
import { type Context, packageName, versionNow } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import { environmentOf, lastRing, liveIn, productionOf } from '../rings.ts';
import { formatVersion, lineFor, tagFor, versionOfTag } from '../semver.ts';

export function ringNamed(ctx: Context, name: string): Ring {
  const ring = ctx.config.rings.find((each) => each.name === name);
  if (!ring) {
    const known = ctx.config.rings.map((each) => `\`${each.name}\``).join(', ');
    throw new MarqueeError('usage', `There is no ring \`${name}\`. The rings are ${known}.`);
  }
  return ring;
}

export function actorOf(ctx: Context): string | null {
  const named = ctx.env.MARQUEE_ACTOR ?? ctx.env.GITHUB_ACTOR;
  if (named) return named;
  if (!ctx.record.where.endsWith('on GitHub')) return null;
  const ran = ctx.run('gh', ['api', 'user', '--jq', '.login']);
  return ran.status === 0 && ran.stdout.trim() !== '' ? ran.stdout.trim() : null;
}

export function lineOfTag(ctx: Context, tag: string): string {
  const version = versionOfTag(ctx.config.tag, tag);
  const template = ctx.config.lines.release;
  if (!version || template === null) return ctx.config.lines.main;
  const line = lineFor(template, version);
  const ref = ctx.git.remoteBranches().includes(line) ? `refs/remotes/origin/${line}` : `refs/heads/${line}`;
  const main = ctx.git.mainRef(ctx.config.lines.main);
  const onMain = main !== null && ctx.git.exists(tag) && ctx.git.isAncestor(tag, main);
  return !onMain && ctx.git.exists(ref) && ctx.git.exists(tag) && ctx.git.isAncestor(tag, ref)
    ? line
    : ctx.config.lines.main;
}

function approvalRefusals(ctx: Context, ring: Ring): { refusals: Refusal[]; says: string | null } {
  if (ring.approvers.length === 0) return { refusals: [], says: null };
  const actor = actorOf(ctx);
  const list = ring.approvers.map((login) => `@${login}`).join(', ');
  if (actor === null) return { refusals: [], says: `Approval: one of ${list}; checked when this runs.` };
  if (ring.approvers.includes(actor)) return { refusals: [], says: `Approval: @${actor}, one of ${list}.` };
  return {
    refusals: [{ gate: 'approval', says: `@${actor} isn't one of ${ring.name}'s approvers (${list}).` }],
    says: null,
  };
}

export function tarballOf(ctx: Context, tag: string): string {
  const name = packageName(ctx).replace(/^@/, '').replace('/', '-');
  return `${name}-${formatVersion(versionOfTag(ctx.config.tag, tag) ?? versionNow(ctx.config))}.tgz`;
}

function unitSteps(ctx: Context, ring: Ring, tag: string, line: string): Step[] {
  if (ring !== lastRing(ctx.config)) return [];
  const steps: Step[] = [];
  const main = line === ctx.config.lines.main;
  for (const unit of ctx.config.units) {
    if (unit.kind === 'npm') {
      const distTag = main ? 'latest' : `release-${versionOfTag(ctx.config.tag, tag)?.major ?? 0}.x`;
      const on = ctx.env.NPM_PUBLISH === 'true';
      steps.push({
        piece: 'npm',
        does: `Publish ${tag}'s tarball to npm under the dist-tag ${distTag}`,
        run: ['npm', 'publish', tarballOf(ctx, tag), '--tag', distTag, '--access', 'public'],
        note: on ? 'NPM_PUBLISH is on.' : 'Skipped: the NPM_PUBLISH switch is off.',
      });
    }
    if (unit.kind === 'pages' && main) {
      const on = ctx.env.DOCS_PAGES === 'true';
      steps.push({
        piece: 'docs',
        does: `Deploy the docs built at ${tag} to GitHub Pages${unit.domain ? ` at ${unit.domain}` : ''}`,
        call: 'the docs workflow: upload-pages-artifact, then deploy-pages',
        note: on ? 'DOCS_PAGES is on.' : 'Skipped: the DOCS_PAGES switch is off.',
      });
    }
  }
  return steps;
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
  const line = lineOfTag(ctx, tag);
  const environment = environmentOf(ctx.config, ring, line);
  const live = liveIn(ctx, environment);
  const production = productionOf(ctx);
  const named = environment === ring.name ? ring.name : `${ring.name} (${environment})`;
  const last = ring === lastRing(ctx.config) && environment === production.environment;
  const says = [
    `Marquee reads ${ctx.record.where}.`,
    last
      ? `${named} runs ${production.tag ?? 'nothing yet'}${production.source === 'deployment' || production.tag === null ? '' : ` (read from the latest ${production.source === 'release' ? 'Release' : 'version tag'}: no Deployment records it)`}.`
      : `${named} runs ${live?.ref ?? 'nothing yet'}; production runs ${production.tag ?? 'nothing yet'}.`,
    `The release: ${tag}, from ${line}.`,
  ];
  const refusals: Refusal[] = [];
  if (!ctx.git.exists(tag))
    refusals.push({ gate: 'release', says: `${tag} isn't tagged yet: a release makes it first.` });
  if (ring.after !== null) {
    const before = ringNamed(ctx, ring.after);
    const there = liveIn(ctx, environmentOf(ctx.config, before, line));
    if (there?.ref !== tag)
      refusals.push({
        gate: 'after',
        says: `${tag} isn't running in ${before.name}, which ${ring.name} comes after.`,
      });
  }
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
      call: `POST repos/${repository}/deployments (environment ${environment}, ref ${tag}, task marquee:promote), then its status: success`,
    },
  ];
  return { command: 'plan', says, facts, refusals, steps };
}
