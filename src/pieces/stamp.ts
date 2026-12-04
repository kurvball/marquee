import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PATTERNS: readonly [RegExp, (version: string) => string][] = [
  [/since: 'unreleased'/g, (version) => `since: '${version}'`],
  [/"x-added-in": "unreleased"/g, (version) => `"x-added-in": "${version}"`],
  [/<Since v="unreleased" \/>/g, (version) => `<Since v="${version}" />`],
];

const STAMPED = /\.(ts|mts|json|md|mdx)$/;

export const stamp = (text: string, version: string): string =>
  PATTERNS.reduce((current, [pattern, replace]) => current.replace(pattern, replace(version)), text);

function filesUnder(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
    const inside = join(path, entry.name);
    if (entry.isDirectory()) return filesUnder(inside);
    return STAMPED.test(entry.name) ? [inside] : [];
  });
}

export function unreleasedIn(root: string, paths: readonly string[]): string[] {
  return paths
    .flatMap((path) => filesUnder(join(root, path)))
    .filter((file) =>
      PATTERNS.some(([pattern]) => new RegExp(pattern.source).test(readFileSync(file, 'utf8'))),
    );
}

export function stampAll(files: readonly string[], version: string): string[] {
  return files.filter((file) => {
    const text = readFileSync(file, 'utf8');
    const stamped = stamp(text, version);
    if (stamped === text) return false;
    writeFileSync(file, stamped);
    return true;
  });
}
