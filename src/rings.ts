import type { Config, Ring } from './config/types.ts';
import type { Context } from './context.ts';
import type { Deployment } from './record/types.ts';
import { compareVersions, lineFor, linePattern, versionOfTag, type Version } from './semver.ts';

export const lastRing = (config: Config): Ring => config.rings[config.rings.length - 1]!;

export function environmentOf(config: Config, ring: Ring, line: string): string {
  if (!config.implicitRing || line === config.lines.main) return ring.name;
  return `${ring.name}/${line.replaceAll('/', '-')}`;
}

export const liveIn = (ctx: Context, environment: string): Deployment | null =>
  ctx.record.deployments(environment).find((deployment) => deployment.state === 'success') ?? null;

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

export function productionOf(ctx: Context): Production {
  const environment = environmentOf(ctx.config, lastRing(ctx.config), ctx.config.lines.main);
  const live = liveIn(ctx, environment);
  if (live) return { tag: live.ref, source: 'deployment', environment, deployment: live.id };
  const release = ctx.record.latestRelease();
  if (release) return { tag: release.tag, source: 'release', environment, deployment: null };
  const main = ctx.git.mainRef(ctx.config.lines.main);
  const tagged = main ? versionTags(ctx, main)[0] : undefined;
  if (tagged) return { tag: tagged.tag, source: 'tag', environment, deployment: null };
  return { tag: null, source: 'none', environment, deployment: null };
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
  const pattern = linePattern(template);
  const remote = ctx.git.remoteBranches();
  const names = remote.length > 0 ? remote : ctx.git.localBranches();
  const prefix = remote.length > 0 ? 'refs/remotes/origin/' : 'refs/heads/';
  return names
    .filter((name) => pattern.test(name))
    .sort()
    .map((name) => {
      const ref = `${prefix}${name}`;
      const latest =
        versionTags(ctx, ref).find((each) => lineFor(template, each.version) === name)?.tag ?? null;
      const environment = ctx.config.implicitRing
        ? environmentOf(ctx.config, lastRing(ctx.config), name)
        : null;
      const runsIn = ctx.config.rings.flatMap((ring) => {
        const live = liveIn(ctx, environmentOf(ctx.config, ring, name));
        return live && latest !== null && ctx.git.exists(live.ref) && ctx.git.isAncestor(live.ref, ref)
          ? [environmentOf(ctx.config, ring, name)]
          : [];
      });
      return { name, ref, latest, environment, runsIn };
    });
}
