import { isObject } from '../json.ts';

export interface Change {
  readonly path: string;
  readonly from?: unknown;
  readonly to?: unknown;
}

export interface Diff {
  readonly added: readonly Change[];
  readonly removed: readonly Change[];
  readonly changed: readonly Change[];
}

const keyOf = (item: unknown, i: number): string => {
  if (isObject(item)) {
    for (const key of ['id', 'name', 'path'])
      if (typeof item[key] === 'string') return `[${key}=${item[key]}]`;
  }
  return `[${i}]`;
};

function flat(value: unknown, path: string, into: Map<string, unknown>): void {
  if (Array.isArray(value)) {
    if (value.length === 0) into.set(path, []);
    const keys = value.map((item, i) => keyOf(item, i));
    const doubled = new Set(keys.filter((key, i) => keys.indexOf(key) !== i));
    value.forEach((item, i) => flat(item, `${path}${doubled.has(keys[i]!) ? `[${i}]` : keys[i]}`, into));
  } else if (isObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) into.set(path, {});
    for (const key of keys) flat(value[key], path === '' ? key : `${path}.${key}`, into);
  } else {
    into.set(path, value);
  }
}

export function jsonDiff(before: unknown, after: unknown): Diff {
  const a = new Map<string, unknown>();
  const b = new Map<string, unknown>();
  flat(before, '', a);
  flat(after, '', b);
  const added = [...b.keys()]
    .filter((key) => !a.has(key))
    .sort()
    .map((path) => ({ path, to: b.get(path) }));
  const removed = [...a.keys()]
    .filter((key) => !b.has(key))
    .sort()
    .map((path) => ({ path, from: a.get(path) }));
  const changed = [...a.keys()]
    .filter((key) => b.has(key) && JSON.stringify(a.get(key)) !== JSON.stringify(b.get(key)))
    .sort()
    .map((path) => ({ path, from: a.get(path), to: b.get(path) }));
  return { added, removed, changed };
}

export const diffSize = (diff: Diff): number => diff.added.length + diff.removed.length + diff.changed.length;
