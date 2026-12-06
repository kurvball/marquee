import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { isObject, parseJson } from '../json.ts';
import { compareVersions, parseVersion } from '../semver.ts';

export const channelFile = (channel: string, target: string): string => {
  if (target.startsWith('windows')) return `${channel}.yml`;
  if (target.startsWith('macos')) return `${channel}-mac.yml`;
  return target === 'linux-arm64' ? `${channel}-linux-arm64.yml` : `${channel}-linux.yml`;
};

export const builderFile = (target: string): string => channelFile('latest', target);

export interface UpdateInfo {
  readonly version: string;
  readonly files: readonly { url: string; sha512: string; size: number }[];
  readonly path: string;
  readonly sha512: string;
  readonly releaseDate: string;
  readonly stagingPercentage?: number;
}

export function readInfo(file: string): UpdateInfo | null {
  if (!existsSync(file)) return null;
  return parse(readFileSync(file, 'utf8')) as UpdateInfo;
}

export function writeInfo(file: string, info: UpdateInfo): void {
  writeFileSync(file, stringify(info, { lineWidth: 0 }));
}

export function offered(feed: string, channel: string, target: string): string | null {
  return readInfo(join(feed, channelFile(channel, target)))?.version ?? null;
}

export interface FeedMove {
  readonly channel: string;
  readonly target: string;
  readonly from: string | null;
  readonly to: string;
  readonly percent: number | null;
  readonly paused: boolean;
}

export interface FeedPlan {
  readonly moves: readonly FeedMove[];
  readonly kept: readonly string[];
  readonly behind: readonly string[];
}

function compared(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === null || right === null) return left === right ? 0 : left === null ? -1 : 1;
  return compareVersions(left, right);
}

export function movesFor(
  feed: string,
  channels: {
    readonly own: readonly string[];
    readonly earlier: readonly string[];
    readonly later: readonly string[];
  },
  targets: readonly string[],
  version: string,
  rollout: number | null,
): FeedPlan {
  const moves: FeedMove[] = [];
  const kept: string[] = [];
  const behind: string[] = [];
  for (const target of targets) {
    for (const channel of channels.own) {
      const file = readInfo(join(feed, channelFile(channel, target)));
      const ahead = channels.later.find((later) => {
        const there = offered(feed, later, target);
        return there !== null && compared(there, version) > 0;
      });
      if (ahead !== undefined) {
        behind.push(
          `${ahead} offers ${offered(feed, ahead, target)} on ${target}, newer than ${version}, so ${channel} would fall behind it`,
        );
        continue;
      }
      if (file !== null && compared(file.version, version) > 0) {
        kept.push(`${channel} keeps ${file.version} on ${target}, newer than ${version}`);
        continue;
      }
      if (file !== null && file.version === version && (file.stagingPercentage ?? null) === rollout) continue;
      moves.push({
        channel,
        target,
        from: file?.version ?? null,
        to: version,
        percent: rollout,
        paused: file?.version === version && file.stagingPercentage === 0,
      });
    }
    for (const channel of channels.earlier) {
      const now = offered(feed, channel, target);
      if (now === null || compared(now, version) < 0)
        moves.push({ channel, target, from: now, to: version, percent: null, paused: false });
    }
  }
  return { moves, kept, behind };
}

export function applyMove(feed: string, move: FeedMove, built: string): void {
  mkdirSync(feed, { recursive: true });
  const info = readInfo(join(built, builderFile(move.target)));
  if (info === null)
    throw new Error(`${builderFile(move.target)} isn't among the built files for ${move.target}.`);
  const beside = readdirSync(built);
  for (const name of new Set([...info.files.map((file) => file.url), info.path])) {
    if (!existsSync(join(built, name)))
      throw new Error(`${builderFile(move.target)} names ${name}, which ${move.target}'s files don't hold.`);
    for (const each of [name, ...beside.filter((other) => other.startsWith(`${name}.`))])
      copyFileSync(join(built, each), join(feed, each));
  }
  const { stagingPercentage: _was, ...rest } = info;
  writeInfo(
    join(feed, channelFile(move.channel, move.target)),
    move.percent === null ? rest : { ...rest, stagingPercentage: move.percent },
  );
}

export function pause(feed: string, channel: string, target: string): boolean {
  const file = join(feed, channelFile(channel, target));
  const info = readInfo(file);
  if (info === null) return false;
  writeInfo(file, { ...info, stagingPercentage: 0 });
  return true;
}

export interface Range {
  readonly v: 1;
  readonly channels: Readonly<Record<string, { readonly minimum: string | null }>>;
  readonly offered: Readonly<Record<string, string>>;
}

export function readRange(feed: string): Range | null {
  const file = join(feed, 'range.json');
  const parsed = existsSync(file) ? parseJson(readFileSync(file, 'utf8')) : null;
  return parsed?.ok && isObject(parsed.value) && isObject(parsed.value.channels)
    ? (parsed.value as unknown as Range)
    : null;
}

export function writeRange(feed: string, channels: readonly string[], minimum: string | null): void {
  mkdirSync(feed, { recursive: true });
  const before = readRange(feed)?.channels ?? {};
  const offeredNow: Record<string, string> = {};
  for (const name of readdirSync(feed)
    .filter((each) => each.endsWith('.yml'))
    .sort()) {
    const info = readInfo(join(feed, name));
    if (info) offeredNow[name.replace(/\.yml$/, '')] = info.version;
  }
  const range: Range = {
    v: 1,
    channels: { ...before, ...Object.fromEntries(channels.map((channel) => [channel, { minimum }])) },
    offered: offeredNow,
  };
  writeFileSync(join(feed, 'range.json'), `${JSON.stringify(range, null, 2)}\n`);
}
