import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repo, type Repo } from './helpers.ts';

export const pkg = (version: string): string =>
  `${JSON.stringify({ name: '@acme/app', version }, null, 2)}\n`;

export function app(
  repos: Repo[],
  config = "lines:\n  release: 'release/{major}.{minor}'\n",
): { app: Repo; origin: string } {
  const made = repo({
    'package.json': pkg('0.4.2'),
    'marquee.yaml': config,
    'src/a.ts': 'a\n',
    'src/b.ts': 'b\n',
  });
  repos.push(made);
  made.write('.git/info/exclude', 'record.json\nrecord.json.assets/\n.marquee/\n');
  made.git('tag', '-a', 'v0.4.2', '-m', 'v0.4.2');
  const holder = repo();
  repos.push(holder);
  const origin = join(holder.dir, 'origin.git');
  made.git('clone', '-q', '--bare', made.dir, origin);
  made.git('remote', 'add', 'origin', origin);
  made.git('fetch', '-q', 'origin');
  return { app: made, origin };
}

export function mergeToMain(r: Repo, branch: string, files: Record<string, string>, message: string): string {
  r.git('switch', '-q', '-c', branch);
  r.commit(message, files);
  r.git('switch', '-q', 'main');
  r.git('merge', '-q', '--no-ff', branch, '-m', `Merge pull request from ${branch}`);
  return r.git('rev-parse', 'HEAD');
}

export const pull = (number: number, title: string, mergeCommit: string, more: object = {}): object => ({
  number,
  title,
  state: 'merged',
  base: 'main',
  head: `fix-${number}`,
  mergeCommit,
  labels: ['hotfix'],
  ...more,
});

export function record(r: Repo, extra: object = {}): void {
  writeFileSync(
    join(r.dir, 'record.json'),
    JSON.stringify({
      v: 1,
      releases: [],
      deployments: [
        {
          id: '1',
          environment: 'production',
          ref: 'v0.4.2',
          task: 'marquee:promote',
          payload: {},
          createdAt: '2026-12-01T00:00:00Z',
          creator: 'owner',
          state: 'success',
        },
      ],
      ...extra,
    }),
  );
}
