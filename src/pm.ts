import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from './config/types.ts';
import { isObject, parseJson } from './json.ts';

export type Manager = 'pnpm' | 'npm' | 'yarn';

export function managerOf(config: Config): Manager {
  const text = existsSync(join(config.root, 'package.json'))
    ? readFileSync(join(config.root, 'package.json'), 'utf8')
    : '';
  const parsed = parseJson(text);
  const field = parsed.ok && isObject(parsed.value) ? parsed.value.packageManager : undefined;
  if (typeof field === 'string') {
    if (field.startsWith('pnpm@')) return 'pnpm';
    if (field.startsWith('yarn@')) return 'yarn';
    if (field.startsWith('npm@')) return 'npm';
  }
  if (existsSync(join(config.root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(config.root, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

export function execArgs(manager: Manager, command: string, args: readonly string[]): string[] {
  if (manager === 'npm') return ['npx', '--no-install', command, ...args];
  return [manager, 'exec', command, ...args];
}
