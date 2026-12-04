import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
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
}

export function movesFor(
  feed: string,
  channels: readonly string[],
  earlier: readonly string[],
  targets: readonly string[],
  version: string,
): FeedMove[] {
  const wanted = parseVersion(version)!;
  const moves: FeedMove[] = [];
  for (const target of targets) {
    for (const channel of channels)
      moves.push({ channel, target, from: offered(feed, channel, target), to: version });
    for (const channel of earlier) {
      const now = offered(feed, channel, target);
      const parsed = now === null ? null : parseVersion(now);
      if (parsed === null || compareVersions(parsed, wanted) < 0)
        moves.push({ channel, target, from: now, to: version });
    }
  }
  return moves;
}

export function applyMove(feed: string, move: FeedMove, built: string, percent: number | null): void {
  mkdirSync(feed, { recursive: true });
  const info = readInfo(join(built, builderFile(move.target)));
  if (info === null)
    throw new Error(`${builderFile(move.target)} isn't among the built files for ${move.target}.`);
  for (const file of info.files) {
    const source = join(built, file.url);
    if (existsSync(source)) copyFileSync(source, join(feed, file.url));
  }
  const next: UpdateInfo = percent === null ? { ...info } : { ...info, stagingPercentage: percent };
  if (percent === null) delete (next as { stagingPercentage?: number }).stagingPercentage;
  writeInfo(join(feed, channelFile(move.channel, move.target)), next);
}

export function pause(feed: string, channel: string, target: string): boolean {
  const file = join(feed, channelFile(channel, target));
  const info = readInfo(file);
  if (info === null) return false;
  writeInfo(file, { ...info, stagingPercentage: 0 });
  return true;
}

export function writeRange(feed: string, minimum: string | null, _targets: readonly string[]): void {
  mkdirSync(feed, { recursive: true });
  const channels: Record<string, string> = {};
  for (const name of readdirSync(feed)
    .filter((each) => each.endsWith('.yml'))
    .sort()) {
    const info = readInfo(join(feed, name));
    if (info) channels[name.replace(/\.yml$/, '')] = info.version;
  }
  writeFileSync(
    join(feed, 'range.json'),
    `${JSON.stringify({ v: 1, minimum, offered: channels }, null, 2)}\n`,
  );
}
