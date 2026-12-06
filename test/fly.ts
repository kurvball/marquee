import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configOf } from '../src/relay/answers.ts';
import { type Ran, type Runner, spawnRunner } from '../src/shell.ts';

export interface FakeApp {
  readonly org: string;
  readonly secrets: Record<string, string>;
  readonly deploys: string[][];
  serves?: string;
  config?: string;
}

const FAILED = (says: string): Ran => ({ status: 1, stdout: '', stderr: `Error: ${says}` });
const DONE = (stdout = ''): Ran => ({ status: 0, stdout, stderr: '' });

const TRIPLE = '"""';

function unquoted(value: string): string {
  for (const quote of ['"', "'"])
    if (value.length >= 2 && value.startsWith(quote) && value.endsWith(quote)) return value.slice(1, -1);
  const at = value.indexOf('#');
  return at === -1 ? value : value.slice(0, at).trimEnd();
}

function secretsFrom(input: string): Record<string, string> {
  const found: Record<string, string> = {};
  const lines = input.split('\n').map((line) => line.replace(/\r$/, ''));
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith('#') || line.trim() === '') continue;
    const at = line.indexOf('=');
    if (at === -1) throw new Error(`Secrets must be provided as NAME=VALUE pairs (${line} is invalid)`);
    const name = line.slice(0, at).trim();
    const value = line.slice(at + 1).replace(/^[ \t]+/, '');
    if (!value.startsWith(TRIPLE)) {
      found[name] = unquoted(value);
      continue;
    }
    if (value.length >= 6 && value.endsWith(TRIPLE)) {
      found[name] = value.slice(3, -3);
      continue;
    }
    let held = `${value.slice(3)}\n`;
    for (i += 1; i < lines.length && !lines[i]!.endsWith(TRIPLE); i += 1) held += `${lines[i]!}\n`;
    if (i === lines.length)
      throw new Error(`Secret ${name} starts a multiline value with """ that is never closed`);
    found[name] = held + lines[i]!.slice(0, -3);
  }
  return found;
}

export class FakeFly {
  readonly apps = new Map<string, FakeApp>();
  readonly calls: string[][] = [];
  readonly leaked: string[] = [];
  failDeploy = false;
  failImport = false;

  readonly token = 'fly-test-token';

  have(name: string, org = 'acme'): this {
    this.apps.set(name, { org, secrets: {}, deploys: [] });
    return this;
  }

  runner(next: Runner = spawnRunner): Runner {
    return (program, args, options = {}) => {
      if (program === 'curl') return this.curl(args.at(-1) ?? '');
      if (program !== 'fly') return next(program, args, options);
      this.calls.push([...args]);
      for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'MARQUEE_SECRETS'])
        if (options.env?.[name]) this.leaked.push(name);
      if (options.env?.FLY_API_TOKEN !== this.token)
        return FAILED('no access token available. Please login with flyctl auth login');
      return this.answer([...args], options.cwd ?? '.', options.input ?? '');
    };
  }

  private curl(url: string): Ran {
    const app = /^https:\/\/([a-z0-9-]+)\.fly\.dev\/version$/.exec(url)?.[1];
    const serves = app === undefined ? undefined : this.apps.get(app)?.serves;
    return serves === undefined
      ? { status: 22, stdout: '', stderr: 'curl: (22) The requested URL returned error: 404' }
      : DONE(JSON.stringify({ v: 1, marquee: serves, config: this.apps.get(app!)?.config }));
  }

  private answer(args: string[], cwd: string, input: string): Ran {
    const flag = (name: string): string | undefined => {
      const at = args.indexOf(name);
      return at === -1 ? undefined : args[at + 1];
    };
    const [group, verb, name] = args;
    if (group === 'apps' && verb === 'list') {
      const org = flag('--org');
      const listed = [...this.apps].filter(([, app]) => app.org === org);
      return DONE(
        JSON.stringify(
          listed.map(([each, app]) => ({
            ID: each,
            Name: each,
            Status: app.deploys.length > 0 ? 'deployed' : 'pending',
            Deployed: app.deploys.length > 0,
            Hostname: `${each}.fly.dev`,
            Organization: { Slug: app.org },
          })),
        ),
      );
    }
    if (group === 'apps' && verb === 'create') {
      if (this.apps.has(name!)) return FAILED('Validation failed: Name has already been taken');
      this.apps.set(name!, { org: flag('--org')!, secrets: {}, deploys: [] });
      return DONE(`New app created: ${name}\n`);
    }
    if (group === 'apps' && verb === 'destroy') {
      if (!args.includes('--yes')) return FAILED('destroying an app needs --yes when not interactive');
      if (!this.apps.delete(name!)) return FAILED(`Could not find App "${name}"`);
      return DONE(`Destroyed app ${name}\n`);
    }
    if (group === 'secrets' && verb === 'import') {
      const app = this.apps.get(flag('--app')!);
      if (!app) return FAILED(`Could not find App "${flag('--app')}"`);
      if (this.failImport)
        return FAILED(`Secrets must be provided as NAME=VALUE pairs (${input} is invalid)`);
      try {
        Object.assign(app.secrets, secretsFrom(input));
      } catch (error) {
        return FAILED(`Failed to parse secrets from stdin: ${(error as Error).message}`);
      }
      return DONE('Secrets are staged for the first deployment\n');
    }
    if (group === 'deploy') {
      const app = this.apps.get(flag('--app')!);
      if (!app) return FAILED(`Could not find App "${flag('--app')}"`);
      const folder = verb !== undefined && !verb.startsWith('--') ? join(cwd, verb) : cwd;
      const config = join(folder, flag('--config') ?? 'fly.toml');
      if (!existsSync(config)) return FAILED(`the config file ${config} doesn't exist`);
      if (this.failDeploy) return FAILED('smoke checks for 1 machine failed');
      const toml = readFileSync(config, 'utf8');
      const version = /MARQUEE_VERSION = '([^']+)'/.exec(toml)?.[1];
      const repository = /MARQUEE_REPOSITORY = '([^']+)'/.exec(toml)?.[1];
      const previews = /MARQUEE_PREVIEWS = '([^']+)'/.exec(toml)?.[1];
      if (version !== undefined) app.serves = version;
      if (repository !== undefined && previews !== undefined)
        app.config = configOf(repository, JSON.parse(previews) as Parameters<typeof configOf>[1]);
      app.deploys.push(args);
      return DONE(`Visit your newly deployed app at https://${flag('--app')}.fly.dev/\n`);
    }
    return FAILED(`unknown command "fly ${args.join(' ')}"`);
  }
}
