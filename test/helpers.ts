import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '../src/cli.ts';
import type { Env } from '../src/context.ts';
import type { Runner } from '../src/shell.ts';

export interface Repo {
  readonly dir: string;
  git(...args: string[]): string;
  write(path: string, text: string): void;
  commit(message: string, files?: Record<string, string>): string;
  remove(): void;
}

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

export function repo(files: Record<string, string> = {}): Repo {
  const dir = mkdtempSync(join(tmpdir(), 'marquee-test-'));
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, '.git', 'info', 'exclude'), 'record.json.assets/\n.marquee/\n_site/\n');
  const commit = (message: string, more: Record<string, string> = {}): string => {
    for (const [path, text] of Object.entries(more)) write(path, text);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  commit('Start', files);
  return { dir, git, write, commit, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

export const packageJson = (version: string, name = '@acme/lib'): string =>
  `${JSON.stringify({ name, version }, null, 2)}\n`;

export interface Said {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

export function cli(dir: string, args: string[], env: Env = {}, run?: Runner): Said {
  let out = '';
  let err = '';
  const code = main(args, {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    out: (text) => {
      out += text;
    },
    err: (text) => {
      err += text;
    },
    now: () => new Date('2026-12-03T12:00:00Z'),
    ...(run && { run }),
  });
  return { code, out, err };
}

export const EMPTY = '{ "v": 1, "releases": [], "deployments": [] }\n';
