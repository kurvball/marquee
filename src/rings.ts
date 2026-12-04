import type { Config, Ring } from './config/types.ts';
import type { Context } from './context.ts';
import { MarqueeError } from './errors.ts';
import type { Deployment } from './record/types.ts';
import { compareVersions, lineFor, linePattern, versionOfTag, type Version } from './semver.ts';

export const MARQUEE_TASKS: readonly string[] = ['marquee:promote', 'marquee:rollback'];

export const lastRing = (config: Config): Ring => config.rings[config.rings.length - 1]!;

export function environmentOf(config: Config, ring: Ring, line: string): string {
  if (!config.implicitRing || line === config.lines.main) return ring.name;
  return `${ring.name}/${line.replaceAll('/', '-')}`;
}

export const isRelease = (ctx: Context, deployment: Deployment): boolean =>
  MARQUEE_TASKS.includes(deployment.task) && versionOfTag(ctx.config.tag, deployment.ref) !== null;

export const liveIn = (ctx: Context, environment: string): Deployment | null =>
  ctx.record
    .deployments(environment)
    .find((deployment) => isRelease(ctx, deployment) && deployment.state === 'success') ?? null;

export interface Production {
  readonly tag: string | null;
  readonly source: 'deployment' | 'release' | 'tag' | 'none';
  readonly environment: string;
  readonly deployment: string | null;
}

export function versionTags(ctx: Context, ref: string): { tag: string; version: Version }[] {
  return ctx.git
    .tagsMerged(ref)
    .flatMap((tag) => {
      const version = versionOfTag(ctx.config.tag, tag);
      return version ? [{ tag, version }] : [];
    })
    .sort((a, b) => compareVersions(b.version, a.version));
}

export function lineBranches(ctx: Context): { name: string; ref: string }[] {
  const template = ctx.config.lines.release;
  if (template === null) return [];
  const pattern = linePattern(template);
  const remote = new Set(ctx.git.remoteBranches().filter((name) => pattern.test(name)));
  const local = ctx.git.localBranches().filter((name) => pattern.test(name));
  return [...new Set([...remote, ...local])]
    .sort()
    .map((name) => ({ name, ref: remote.has(name) ? `refs/remotes/origin/${name}` : `refs/heads/${name}` }));
}

export function onMain(ctx: Context, commitish: string): boolean {
  const main = ctx.git.mainRef(ctx.config.lines.main);
  return main !== null && ctx.git.exists(commitish) && ctx.git.isAncestor(commitish, main);
}

export function lineOf(ctx: Context, tag: string): string {
  const main = ctx.config.lines.main;
  const template = ctx.config.lines.release;
  if (template === null) return main;
  const branches = lineBranches(ctx);
  const version = versionOfTag(ctx.config.tag, tag);
  const named = version ? lineFor(template, version) : null;
  if (!ctx.git.exists(tag)) {
    const current = ctx.git.currentBranch() ?? ctx.env.GITHUB_REF_NAME ?? null;
    if (current !== null && current === named && branches.some((branch) => branch.name === current))
      return current;
    return main;
  }
  if (onMain(ctx, tag)) return main;
  const found = branches.find((branch) => branch.name === named && ctx.git.isAncestor(tag, branch.ref));
  return found?.name ?? main;
}

function releaseOnMain(ctx: Context): string | null {
  const published = ctx.record.releases().filter((release) => !release.draft && !release.prerelease);
  if (published.length === 0) return null;
  const tags = new Set(ctx.git.tags());
  if (!tags.has(published[0]!.tag)) {
    throw new MarqueeError(
      'record',
      `The newest Release, ${published[0]!.tag}, has no tag in this clone, so Marquee can't tell which line it is on. Fetch the tags (\`git fetch --tags\`, or \`fetch-depth: 0\` in actions/checkout) and run it again.`,
    );
  }
  return published.find((release) => tags.has(release.tag) && onMain(ctx, release.tag))?.tag ?? null;
}

export function productionOf(ctx: Context): Production {
  const environment = environmentOf(ctx.config, lastRing(ctx.config), ctx.config.lines.main);
  const live = liveIn(ctx, environment);
  if (live) return { tag: live.ref, source: 'deployment', environment, deployment: live.id };
  const release = releaseOnMain(ctx);
  if (release) return { tag: release, source: 'release', environment, deployment: null };
  const main = ctx.git.mainRef(ctx.config.lines.main);
  const tagged = main ? versionTags(ctx, main)[0] : undefined;
  if (tagged) return { tag: tagged.tag, source: 'tag', environment, deployment: null };
  return { tag: null, source: 'none', environment, deployment: null };
}

export function firstHotfixRing(config: Config): Ring | null {
  return config.rings.find((ring) => ring.hotfix) ?? null;
}

export interface Line {
  readonly name: string;
  readonly ref: string;
  readonly latest: string | null;
  readonly environment: string | null;
  readonly runsIn: readonly string[];
}

export function openLines(ctx: Context): Line[] {
  const template = ctx.config.lines.release;
  if (template === null) return [];
  return lineBranches(ctx).map(({ name, ref }) => {
    const latest =
      versionTags(ctx, ref).find((each) => lineFor(template, each.version) === name && !onMain(ctx, each.tag))
        ?.tag ?? null;
    const environment = ctx.config.implicitRing
      ? environmentOf(ctx.config, lastRing(ctx.config), name)
      : null;
    const runsIn = ctx.config.rings.flatMap((ring) => {
      const where = environmentOf(ctx.config, ring, name);
      const live = liveIn(ctx, where);
      return live && lineOf(ctx, live.ref) === name ? [where] : [];
    });
    return { name, ref, latest, environment, runsIn };
  });
}
