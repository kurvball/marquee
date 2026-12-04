import { generateKeyPairSync } from 'node:crypto';
import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { cli, EMPTY, repo, type Repo } from './helpers.ts';

const FIXTURE = fileURLToPath(new URL('../examples/desktop/', import.meta.url));
const key = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SECRETS = {
  MARQUEE_SECRETS: JSON.stringify({ FIXTURE_SIGNING_KEY: key }),
  GITHUB_REPOSITORY: 'acme/fixture',
};

export const OWNER = { GITHUB_ACTOR: 'acme-owner' };

export function fixture(repos: Repo[]): Repo {
  const app = repo();
  repos.push(app);
  cpSync(FIXTURE, app.dir, { recursive: true });
  app.commit('The fixture app');
  app.write('record.json', EMPTY);
  return app;
}

export const run = (app: Repo, args: string[], env: Record<string, string> = {}) => {
  const said = cli(app.dir, [...args, '--json', '--record', 'file:record.json'], { ...SECRETS, ...env });
  return {
    code: said.code,
    ...(JSON.parse(said.out) as {
      outcome: string;
      error?: string;
      refusals: { gate: string; says: string }[];
      steps: { does: string; result?: string }[];
    }),
  };
};

export const bump = (app: Repo, version: string, changelog: string): void => {
  const manifest = JSON.parse(readFileSync(join(app.dir, 'package.json'), 'utf8')) as Record<string, unknown>;
  app.write('package.json', `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
  app.write('CHANGELOG.md', `# Changelog\n\n## ${version}\n\n- ${changelog}\n`);
  app.commit(`Version Packages (main), ${version}`);
};

export const feed = (app: Repo, file: string) =>
  parse(readFileSync(join(app.dir, 'feed', file), 'utf8')) as {
    version: string;
    stagingPercentage?: number;
    path: string;
    sha512: string;
  };
