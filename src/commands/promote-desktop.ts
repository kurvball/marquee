import { mkdirSync, renameSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { DesktopUnit, Ring } from '../config/types.ts';
import type { Context } from '../context.ts';
import type { Refusal, Step } from '../plan.ts';
import { assetPrefix } from '../pieces/desktop.ts';
import { applyMove, channelFile, movesFor, writeRange } from '../pieces/feed.ts';
import { PLAN_MODE } from '../pieces/servers.ts';
import { formatVersion, versionOfTag } from '../semver.ts';
import { atLeast, type ManifestFile } from './plan.ts';

function feedOf(ctx: Context, name: string): { adapter: string; path: string } {
  const target = ctx.config.targets.find((each) => each.name === name)!;
  const path = String(target.options.path);
  return {
    adapter: target.adapter,
    path: target.options.store === 'bucket' ? path : join(ctx.config.root, path),
  };
}

const TAURI_PLATFORMS: Readonly<Record<string, string>> = {
  'macos-arm64': 'darwin-aarch64',
  'macos-x64': 'darwin-x86_64',
  'linux-x64': 'linux-x86_64',
  'linux-arm64': 'linux-aarch64',
  'windows-x64': 'windows-x86_64',
  'windows-arm64': 'windows-aarch64',
};

export function desktopVersionOf(
  ctx: Context,
  manifest: ManifestFile,
  unit: string,
): { version: string; from: string } | null {
  if (manifest.built.some((each) => each.unit === unit))
    return { version: manifest.version, from: manifest.release };
  const kept = manifest.kept.find((each) => each.unit === unit);
  if (!kept) return null;
  const version = versionOfTag(ctx.config.tag, kept.from);
  return version ? { version: formatVersion(version), from: kept.from } : null;
}

export function fetchDesktop(
  ctx: Context,
  from: string,
  unit: string,
  identity: string,
  target: string,
): string {
  const folder = join(ctx.config.root, '.marquee', 'feed', from, unit, identity, target);
  const prefix = assetPrefix(unit, identity, target);
  const release = ctx.record.release(from);
  if (!release) throw new Error(`There is no Release ${from} to take ${unit}'s files from.`);
  mkdirSync(folder, { recursive: true });
  for (const asset of release.assets.filter((each) => each.name.startsWith(prefix))) {
    const file = ctx.record.download(from, asset.name, folder);
    if (file === null) throw new Error(`${from}'s ${asset.name} couldn't be downloaded.`);
    renameSync(file, join(folder, asset.name.slice(prefix.length)));
  }
  return folder;
}

export function desktopSteps(
  ctx: Context,
  ring: Ring,
  manifest: ManifestFile,
  rollout: number | null,
): { steps: Step[]; refusals: Refusal[]; says: string[]; channels: Record<string, string> } {
  const desktop = ring.desktop!;
  const unit = ctx.config.units.find(
    (each): each is DesktopUnit =>
      each.name === desktop.unit && (each.kind === 'electron' || each.kind === 'tauri'),
  )!;
  const feed = feedOf(ctx, desktop.feed);
  const built = desktopVersionOf(ctx, manifest, unit.name);
  if (built === null)
    return {
      steps: [],
      refusals: [{ gate: 'desktop', says: `${manifest.release}'s manifest holds no ${unit.name}.` }],
      says: [],
      channels: {},
    };
  const position = ctx.config.rings.indexOf(ring);
  const sharing = (each: Ring): boolean =>
    each.desktop?.feed === desktop.feed && each.desktop.identity === desktop.identity;
  const channelsOf = (rings: readonly Ring[]): string[] =>
    rings.filter(sharing).flatMap((each) => each.desktop!.channels);
  const tauri = feed.adapter === 'tauri-feed';
  const planned = tauri
    ? {
        moves: desktop.channels.flatMap((channel) =>
          unit.targets.map((target) => ({
            channel,
            target,
            from: null,
            to: built.version,
            percent: rollout,
            paused: false,
          })),
        ),
        kept: [],
        behind: [],
      }
    : movesFor(
        feed.path,
        {
          own: desktop.channels,
          earlier: channelsOf(ctx.config.rings.slice(0, position)),
          later: channelsOf(ctx.config.rings.slice(position + 1)),
        },
        unit.targets,
        built.version,
        rollout,
      );
  const refusals: Refusal[] = planned.behind.map((says) => ({ gate: 'channels', says: `${says}.` }));
  if (manifest.desktopMinimum !== null && !atLeast(built.version, manifest.desktopMinimum)) {
    refusals.push({
      gate: 'range',
      says: `${ring.name}'s channels would offer ${unit.name} ${built.version}, which ${manifest.release}'s servers don't accept (they need ${manifest.desktopMinimum} or later).`,
    });
  }
  const steps: Step[] = planned.moves.map((move) => ({
    piece: 'desktop',
    does: `${move.paused ? 'Resume' : 'Offer'} ${unit.name} ${move.to} on ${move.channel} for ${move.target}${move.paused ? ', which a rollback paused,' : ''}${desktop.channels.includes(move.channel) ? (move.percent === null ? '' : ` to ${move.percent}% of users`) : `, so ${move.channel} offers no less than ${desktop.channels.join(', ')}`}`,
    call: tauri
      ? `${feed.path}/${move.channel}/latest.json: platforms.${TAURI_PLATFORMS[move.target] ?? move.target} → ${move.to}, signed with the updater key`
      : `${relative(ctx.config.root, feed.path)}/${channelFile(move.channel, move.target)}: ${move.from ?? 'nothing'} → ${move.to}`,
    ...(feed.adapter === 'tauri-feed' ? { note: `The Tauri feed is ${PLAN_MODE}.` } : {}),
    act: () => {
      if (tauri) throw new Error(`The Tauri feed is ${PLAN_MODE}.`);
      applyMove(feed.path, move, fetchDesktop(ctx, built.from, unit.name, desktop.identity, move.target));
      return undefined;
    },
  }));
  const channels = Object.fromEntries(
    [...new Set(planned.moves.map((move) => move.channel))].map((channel) => [channel, built.version]),
  );
  if (planned.moves.length > 0) {
    steps.push({
      piece: 'desktop',
      does: `Write the range ${manifest.release}'s servers accept beside ${desktop.channels.join(', ')}`,
      call: `${relative(ctx.config.root, feed.path)}/range.json: ${desktop.channels.join(', ')} minimum ${manifest.desktopMinimum ?? 'none'}`,
      act: () => {
        writeRange(feed.path, desktop.channels, manifest.desktopMinimum);
        return undefined;
      },
    });
  }
  return { steps, refusals, says: planned.kept.map((each) => `${each}.`), channels };
}
