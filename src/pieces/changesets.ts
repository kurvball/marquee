import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { type Bump, bumped, type Version } from '../semver.ts';

export interface Waiting {
  readonly file: string;
  readonly bumps: Readonly<Record<string, Bump>>;
}

const FRONT = /^---\n([\s\S]*?)\n---/;
const RANK: Readonly<Record<Bump, number>> = { patch: 0, minor: 1, major: 2 };

export function waitingChangesets(root: string): Waiting[] {
  const folder = join(root, '.changeset');
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .sort()
    .map((name) => {
      const match = FRONT.exec(readFileSync(join(folder, name), 'utf8'));
      const front = match ? (parse(match[1]!) as Record<string, string> | null) : null;
      const bumps = Object.fromEntries(
        Object.entries(front ?? {}).filter((entry): entry is [string, Bump] => entry[1] in RANK),
      );
      return { file: join('.changeset', name), bumps };
    });
}

export function bumpFor(waiting: readonly Waiting[], name: string): Bump | null {
  return waiting.reduce<Bump | null>((top, each) => {
    const bump = each.bumps[name];
    if (!bump) return top;
    return top === null || RANK[bump] > RANK[top] ? bump : top;
  }, null);
}

export function nextVersion(current: Version, waiting: readonly Waiting[], name: string): Version | null {
  const bump = bumpFor(waiting, name);
  return bump ? bumped(current, bump) : null;
}

export interface Collision {
  readonly line: string;
  readonly latest: Version;
}

export function collisionOf(
  next: Version,
  lines: readonly { name: string; latest: Version | null }[],
): Collision | null {
  const found = lines.find(
    (line) => line.latest !== null && line.latest.major === next.major && line.latest.minor === next.minor,
  );
  return found ? { line: found.name, latest: found.latest! } : null;
}

export function raisable(waiting: readonly Waiting[], name: string): Waiting | null {
  return waiting.find((each) => each.bumps[name] === 'patch') ?? null;
}

export function raiseToMinor(root: string, file: string, name: string): void {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const raised = text.replace(new RegExp(`^(\\s*['"]?${escaped}['"]?\\s*:\\s*)patch\\s*$`, 'm'), '$1minor');
  writeFileSync(path, raised);
}
