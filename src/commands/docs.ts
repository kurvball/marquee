import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PagesUnit } from '../config/types.ts';
import type { Context } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import { isObject, parseJson } from '../json.ts';
import type { Plan, Step } from '../plan.ts';
import { productionOf } from '../rings.ts';
import { compareVersions, versionOfTag } from '../semver.ts';

export interface Mount {
  readonly path: string;
  readonly release: string;
  readonly asset: string;
  readonly there: boolean;
}

function servedBy(
  ctx: Context,
  unit: PagesUnit,
  tag: string,
  asset: string,
  seen = new Set<string>(),
): string | null {
  const release = ctx.record.release(tag);
  if (release?.assets.some((each) => each.name === asset)) return tag;
  if (seen.has(tag)) return null;
  seen.add(tag);
  const text = ctx.record.asset(tag, 'manifest.json');
  const parsed = text === null ? null : parseJson(text);
  const kept =
    parsed?.ok && isObject(parsed.value)
      ? (parsed.value.kept as { unit: string; from: string }[] | undefined)
      : undefined;
  const from = kept?.find((each) => each.unit === unit.name)?.from;
  return from ? servedBy(ctx, unit, from, asset, seen) : null;
}

export function mountsOf(ctx: Context, unit: PagesUnit): Mount[] {
  const releases = ctx.record
    .releases()
    .filter((release) => !release.draft && !release.prerelease)
    .flatMap((release) => {
      const version = versionOfTag(ctx.config.tag, release.tag);
      return version ? [{ release, version }] : [];
    })
    .sort((a, b) => compareVersions(b.version, a.version));
  const production = productionOf(ctx).tag;
  const root = releases.find((each) => each.release.tag === production) ?? releases[0];
  if (!root) return [];
  const mount = (path: string, tag: string, asset: string): Mount => {
    const from = servedBy(ctx, unit, tag, asset);
    return { path, release: from ?? tag, asset, there: from !== null };
  };
  const mounts: Mount[] = [mount('/', root.release.tag, 'docs-site.tar.gz')];
  const majors = new Map<number, string>();
  for (const each of releases) {
    if (each.version.major >= root.version.major || majors.has(each.version.major)) continue;
    majors.set(each.version.major, each.release.tag);
  }
  for (const [major, tag] of [...majors].sort((a, b) => b[0] - a[0])) {
    mounts.push(mount(`/v${major}/`, tag, `docs-site-v${major}.tar.gz`));
  }
  return mounts;
}

export function docsPlan(ctx: Context, out: string): Plan {
  const unit = ctx.config.units.find((each): each is PagesUnit => each.kind === 'pages');
  if (!unit)
    throw new MarqueeError('config', 'marquee.yaml has no `pages` unit, so there are no docs to deploy.');
  const site = resolve(ctx.config.root, out);
  const mounts = mountsOf(ctx, unit).filter((mount) => mount.path === '/' || unit.frozen);
  const says = [
    `Marquee reads ${ctx.record.where}.`,
    `The site goes to ${site}${unit.domain ? `, for ${unit.domain}` : ''}.`,
  ];
  const facts = { site, mounts: mounts.map((mount) => `${mount.path} ${mount.release}`) };
  if (mounts.length === 0) {
    return {
      command: 'docs',
      says: [...says, 'No published Release holds docs yet.'],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const refusals = mounts[0]!.there
    ? []
    : [
        {
          gate: 'docs',
          says: `${mounts[0]!.release} has no docs-site.tar.gz, and no release it kept its docs from has one, so / would be empty.`,
        },
      ];
  const steps: Step[] = [
    {
      piece: 'docs',
      does: `Empty ${out}`,
      call: `rm -rf ${site}`,
      act: () => {
        rmSync(site, { recursive: true, force: true });
        mkdirSync(site, { recursive: true });
        return undefined;
      },
    },
  ];
  for (const mount of mounts) {
    const into = join(site, mount.path);
    const tar = ['tar', '-xzf', `<${mount.asset}>`, '-C', into];
    steps.push({
      piece: 'docs',
      does: `Serve ${mount.release}'s ${mount.asset} at ${mount.path}`,
      call: `gh release download ${mount.release} --pattern ${mount.asset}, then tar -xzf into ${mount.path}`,
      ...(mount.there
        ? {}
        : { skip: `${mount.release} has no ${mount.asset}, so ${mount.path} is left out` }),
      act: () => {
        const work = join(ctx.config.root, '.marquee', 'docs', mount.release);
        const file = ctx.record.download(mount.release, mount.asset, work);
        if (file === null) throw new Error(`${mount.release} has no ${mount.asset} to download.`);
        mkdirSync(into, { recursive: true });
        const ran = ctx.run(tar[0]!, ['-xzf', file, '-C', into]);
        if (ran.status !== 0) throw new Error(`tar -xzf ${file} failed: ${ran.stderr.trim()}`);
        return into;
      },
    });
  }
  if (unit.domain) {
    steps.push({
      piece: 'docs',
      does: `Serve the site at ${unit.domain}, over HTTPS`,
      call: `PUT repos/${ctx.repository ?? '<repository>'}/pages (cname ${unit.domain}, https_enforced true)`,
      ...(ctx.env.DOCS_PAGES === 'true' ? {} : { skip: 'the DOCS_PAGES switch is off' }),
      act: () => {
        const ran = ctx.run('gh', [
          'api',
          '-X',
          'PUT',
          `repos/${ctx.repository}/pages`,
          '-f',
          `cname=${unit.domain}`,
          '-F',
          'https_enforced=true',
        ]);
        if (ran.status !== 0) throw new Error(`Setting the Pages domain failed: ${ran.stderr.trim()}`);
        return undefined;
      },
    });
  }
  return { command: 'docs', says, facts, refusals, steps };
}
