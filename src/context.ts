import { readFileSync } from 'node:fs';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { loadConfig } from './config/load.ts';
import type { Config } from './config/types.ts';
import { MarqueeError } from './errors.ts';
import { Git } from './git.ts';
import { isObject, parseJson } from './json.ts';
import { FileRecord } from './record/file.ts';
import { GitHubRecord } from './record/github.ts';
import type { RecordStore } from './record/types.ts';
import { parseVersion, type Version } from './semver.ts';
import { type Ran, type Runner, spawnRunner } from './shell.ts';

export type Env = Readonly<Record<string, string | undefined>>;

export interface Context {
  readonly config: Config;
  readonly git: Git;
  readonly record: RecordStore;
  readonly run: Runner;
  readonly env: Env;
  readonly now: () => Date;
  readonly repository: string | null;
}

export interface ContextOptions {
  readonly cwd: string;
  readonly config?: string;
  readonly record?: string;
  readonly run?: Runner;
  readonly env?: Env;
  readonly now?: () => Date;
}

export function repositoryOf(config: Config, env: Env, git: Git): string | null {
  return config.repository ?? env.GITHUB_REPOSITORY ?? git.originRepository();
}

export function recordFor(
  choice: string,
  cwd: string,
  repository: string | null,
  run: Runner,
  now: () => Date,
): RecordStore {
  if (choice.startsWith('file:')) {
    const path = choice.slice('file:'.length);
    if (path === '')
      throw new MarqueeError('usage', '--record file: needs a path, such as --record file:record.json.');
    return new FileRecord(isAbsolute(path) ? path : resolve(cwd, path), now);
  }
  if (choice !== 'github')
    throw new MarqueeError('usage', `--record is github or file:<path>, not ${choice}.`);
  if (repository === null) {
    throw new MarqueeError(
      'config',
      "Marquee can't tell which GitHub repository this is: set `repository` in marquee.yaml, or give an `origin` remote on github.com, or use --record file:<path>.",
    );
  }
  return new GitHubRecord(repository, run);
}

export function contextFor(options: ContextOptions): Context {
  const run = options.run ?? spawnRunner;
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const config = loadConfig(options.cwd, options.config);
  const git = new Git(config.root, run);
  const repository = repositoryOf(config, env, git);
  let record: RecordStore | undefined;
  const choice = options.record ?? env.MARQUEE_RECORD ?? 'github';
  return {
    config,
    git,
    run,
    env,
    now,
    repository,
    get record(): RecordStore {
      record ??= recordFor(choice, options.cwd, repository, run, now);
      return record;
    },
  };
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

export function versionNow(config: Config, read: (path: string) => string | null = readOrNull): Version {
  const file = join(config.root, config.versionFile);
  const text = read(file);
  if (text === null) {
    throw new MarqueeError(
      'config',
      `There is no version file at ${file}. Marquee reads \`version-file\` (${config.versionFile} unless marquee.yaml says otherwise) beside marquee.yaml.`,
    );
  }
  const parsed = parseJson(text);
  const value = parsed.ok && isObject(parsed.value) ? parsed.value.version : undefined;
  const version = typeof value === 'string' ? parseVersion(value) : null;
  if (!version) throw new MarqueeError('config', `${file} has no \`version\` Marquee can read as X.Y.Z.`);
  return version;
}

export function packageName(ctx: { readonly config: Config }, dir = '.'): string {
  const text = readOrNull(join(ctx.config.root, dir, dir === '.' ? ctx.config.versionFile : 'package.json'));
  const parsed = parseJson(text ?? '');
  const name = parsed.ok && isObject(parsed.value) ? parsed.value.name : undefined;
  return typeof name === 'string' ? name : 'package';
}

export function onRecord(ctx: { readonly record: RecordStore }, onGitHub: string, inFile: string): string {
  return ctx.record instanceof FileRecord ? `${ctx.record.path}: ${inFile}` : onGitHub;
}

export const WITHHELD: readonly string[] = [
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'NODE_AUTH_TOKEN',
  'NPM_TOKEN',
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_URL',
  'MARQUEE_SECRETS',
  'FLY_API_TOKEN',
  'FLY_ACCESS_TOKEN',
  'MARQUEE_ANSWERS_TOKEN',
  'NPM_CONFIG_USERCONFIG',
  'npm_config_userconfig',
];

export const withheld = (): Record<string, undefined> =>
  Object.fromEntries(WITHHELD.map((name) => [name, undefined]));

export function distTagFor(config: Config, line: string): string {
  if (line === config.lines.main) return 'latest';
  const slug = line.replaceAll('/', '-');
  return /^[a-uw-z]/i.test(slug) && !/^x(\.|$)/i.test(slug) ? slug : `release-${slug}`;
}

export function runCommand(ctx: Context, command: string, env: Readonly<Record<string, string>> = {}): Ran {
  const bin = join(ctx.config.root, 'node_modules', '.bin');
  return ctx.run('sh', ['-c', command], {
    cwd: ctx.config.root,
    env: { ...withheld(), ...env, PATH: `${bin}${delimiter}${ctx.env.PATH ?? process.env.PATH ?? ''}` },
  });
}
