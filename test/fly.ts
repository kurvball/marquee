import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type Ran, type Runner, spawnRunner } from '../src/shell.ts';

export interface FakeApp {
  readonly org: string;
  readonly secrets: Record<string, string>;
  readonly deploys: string[][];
}

const FAILED = (says: string): Ran => ({ status: 1, stdout: '', stderr: `Error: ${says}` });
const DONE = (stdout = ''): Ran => ({ status: 0, stdout, stderr: '' });

function secretsFrom(input: string): Record<string, string> {
  const found: Record<string, string> = {};
  const lines = input.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const at = line.indexOf('=');
    if (at < 1) continue;
    const name = line.slice(0, at);
    let value = line.slice(at + 1);
    if (value.startsWith('"""')) {
      value = value.slice(3);
      while (!value.endsWith('"""') && i + 1 < lines.length) value += `\n${lines[(i += 1)]!}`;
      value = value.slice(0, -3);
    }
    found[name] = value;
  }
  return found;
}

export class FakeFly {
  readonly apps = new Map<string, FakeApp>();
  readonly calls: string[][] = [];
  readonly leaked: string[] = [];
  failDeploy = false;

  readonly token = 'fly-test-token';

  have(name: string, org = 'acme'): this {
    this.apps.set(name, { org, secrets: {}, deploys: [] });
    return this;
  }

  runner(next: Runner = spawnRunner): Runner {
    return (program, args, options = {}) => {
      if (program !== 'fly') return next(program, args, options);
      this.calls.push([...args]);
      for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'MARQUEE_SECRETS'])
        if (options.env?.[name]) this.leaked.push(name);
      if (options.env?.FLY_API_TOKEN !== this.token)
        return FAILED('no access token available. Please login with flyctl auth login');
      return this.answer([...args], options.cwd ?? '.', options.input ?? '');
    };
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
      Object.assign(app.secrets, secretsFrom(input));
      return DONE('Secrets are staged for the first deployment\n');
    }
    if (group === 'deploy') {
      const app = this.apps.get(flag('--app')!);
      if (!app) return FAILED(`Could not find App "${flag('--app')}"`);
      if (!existsSync(join(cwd, flag('--config') ?? 'fly.toml')))
        return FAILED(`the config file ${flag('--config')} doesn't exist`);
      if (this.failDeploy) return FAILED('smoke checks for 1 machine failed');
      app.deploys.push(args);
      return DONE(`Visit your newly deployed app at https://${flag('--app')}.fly.dev/\n`);
    }
    return FAILED(`unknown command "fly ${args.join(' ')}"`);
  }
}
