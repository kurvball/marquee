import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PATTERNS: readonly [RegExp, (version: string) => string][] = [
  [/since: (['"])unreleased\1/g, (version) => `since: '${version}'`],
  [/"x-added-in": "unreleased"/g, (version) => `"x-added-in": "${version}"`],
  [/<Since v=(["'])unreleased\1/g, (version) => `<Since v=$1${version}$1`],
  [/^(\s*added:\s*)['"]?unreleased['"]?\s*$/gm, (version) => `$1${version}`],
];

const STAMPED = /\.(ts|mts|json|md|mdx)$/;

const asNamedFile =
  (version: string) =>
  (text: string): string =>
    text.replaceAll('"unreleased"', `"${version}"`);

export const stamp = (text: string, version: string): string =>
  PATTERNS.reduce((current, [pattern, replace]) => current.replace(pattern, replace(version)), text);

function filesUnder(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
    const inside = join(path, entry.name);
    if (entry.isDirectory()) return filesUnder(inside);
    return STAMPED.test(entry.name) ? [inside] : [];
  });
}

export interface Stampable {
  readonly file: string;
  readonly whole: boolean;
}

export function unreleasedIn(root: string, paths: readonly string[]): Stampable[] {
  return paths.flatMap((path) => {
    const full = join(root, path);
    if (!existsSync(full)) return [];
    if (!statSync(full).isDirectory()) {
      const whole = full.endsWith('.json');
      const text = readFileSync(full, 'utf8');
      return (whole ? text.includes('"unreleased"') : stamp(text, '0.0.0') !== text)
        ? [{ file: full, whole }]
        : [];
    }
    return filesUnder(full)
      .filter((file) => stamp(readFileSync(file, 'utf8'), '0.0.0') !== readFileSync(file, 'utf8'))
      .map((file) => ({ file, whole: false }));
  });
}

export function stampAll(files: readonly Stampable[], version: string): string[] {
  return files.flatMap(({ file, whole }) => {
    const text = readFileSync(file, 'utf8');
    const stamped = whole ? asNamedFile(version)(text) : stamp(text, version);
    if (stamped === text) return [];
    writeFileSync(file, stamped);
    return [file];
  });
}
