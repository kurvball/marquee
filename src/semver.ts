export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: readonly string[];
}

const PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(text: string): Version | null {
  const match = PATTERN.exec(text);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.') : [],
  };
}

export const formatVersion = (version: Version): string =>
  `${version.major}.${version.minor}.${version.patch}${version.pre.length > 0 ? `-${version.pre.join('.')}` : ''}`;

function comparePre(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) - Number(y);
    if (xn !== yn) return xn ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch || comparePre(a.pre, b.pre);
}

export type Bump = 'major' | 'minor' | 'patch';

export function bumped(version: Version, bump: Bump): Version {
  if (bump === 'major') return { major: version.major + 1, minor: 0, patch: 0, pre: [] };
  if (bump === 'minor') return { major: version.major, minor: version.minor + 1, patch: 0, pre: [] };
  return { major: version.major, minor: version.minor, patch: version.patch + 1, pre: [] };
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const tagFor = (template: string, version: string): string =>
  template.replaceAll('{version}', version);

export function versionOfTag(template: string, tag: string): Version | null {
  const [before, after] = template.split('{version}') as [string, string];
  if (!tag.startsWith(before) || !tag.endsWith(after)) return null;
  return parseVersion(tag.slice(before.length, tag.length - after.length));
}

export function lineFor(template: string, version: Version): string {
  return template.replaceAll('{major}', String(version.major)).replaceAll('{minor}', String(version.minor));
}

export function lineHolds(template: string, line: string, version: Version): boolean {
  return lineFor(template, version) === line;
}

export function linePattern(template: string): RegExp {
  const pattern = escaped(template).replaceAll('\\{major\\}', '(\\d+)').replaceAll('\\{minor\\}', '(\\d+)');
  return new RegExp(`^${pattern}$`);
}

export const isSnapshot = (version: Version): boolean =>
  version.major === 0 && version.minor === 0 && version.patch === 0 && version.pre.length > 0;
