import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cli, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const pkg = (version: string): string => `${JSON.stringify({ name: '@acme/app', version }, null, 2)}\n`;

function app(): { app: Repo; origin: string } {
  const made = repo({
    'package.json': pkg('0.4.2'),
    'marquee.yaml': "lines:\n  release: 'release/{major}.{minor}'\n",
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

function mergeToMain(r: Repo, branch: string, files: Record<string, string>, message: string): string {
  r.git('switch', '-q', '-c', branch);
  r.commit(message, files);
  r.git('switch', '-q', 'main');
  r.git('merge', '-q', '--no-ff', branch, '-m', `Merge pull request from ${branch}`);
  return r.git('rev-parse', 'HEAD');
}

function record(r: Repo, extra: object = {}): void {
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

describe('marquee hotfix', () => {
  it('cuts the line from production, picks the fix with -x, pushes it and opens the pull request', () => {
    const { app: a, origin } = app();
    mergeToMain(a, 'pending', { 'src/b.ts': 'b, pending\n' }, 'Pending work');
    const fix = mergeToMain(a, 'fix', { 'src/a.ts': 'a, fixed\n' }, 'Fix a');
    a.git('push', '-q', 'origin', 'main');
    record(a, {
      pulls: [
        {
          number: 12,
          title: 'Fix a',
          state: 'merged',
          base: 'main',
          head: 'fix',
          mergeCommit: fix,
          labels: ['hotfix'],
        },
      ],
    });
    const planned = cli(a.dir, ['hotfix', '--pr', '12', '--record', 'file:record.json']);
    expect(planned.out).toContain('Production runs v0.4.2 (Deployment 1), so the line is release/0.4.');
    expect(planned.out).toContain('Cut release/0.4 from v0.4.2');
    expect(cli(a.dir, ['hotfix', '--pr', '12', '--record', 'file:record.json', '--yes']).code).toBe(0);
    const line = execFileSync('git', ['rev-parse', 'release/0.4'], { cwd: origin, encoding: 'utf8' }).trim();
    expect(line).toBe(a.git('rev-parse', 'v0.4.2^{commit}'));
    const head = execFileSync('git', ['log', '-1', '--format=%B', 'marquee/hotfix/release-0.4-12'], {
      cwd: origin,
      encoding: 'utf8',
    });
    expect(head).toContain(`(cherry picked from commit ${fix})`);
    expect(
      execFileSync('git', ['show', 'marquee/hotfix/release-0.4-12:src/b.ts'], {
        cwd: origin,
        encoding: 'utf8',
      }),
    ).toBe('b\n');
    const pulls = (
      JSON.parse(readFileSync(join(a.dir, 'record.json'), 'utf8')) as {
        pulls: { base: string; head: string }[];
      }
    ).pulls;
    expect(pulls.at(-1)).toMatchObject({ base: 'release/0.4', head: 'marquee/hotfix/release-0.4-12' });
  });

  it('refuses a pick that conflicts, with the files and the commands to port it by hand', () => {
    const { app: a } = app();
    mergeToMain(a, 'pending', { 'src/a.ts': 'a, pending\n' }, 'Pending work');
    const fix = mergeToMain(a, 'fix', { 'src/a.ts': 'a, pending, fixed\n' }, 'Fix a');
    record(a, {
      pulls: [
        {
          number: 12,
          title: 'Fix a',
          state: 'merged',
          base: 'main',
          head: 'fix',
          mergeCommit: fix,
          labels: [],
        },
      ],
    });
    const said = cli(a.dir, ['hotfix', '--pr', '12', '--record', 'file:record.json', '--yes']);
    expect(said.code).toBe(1);
    expect(said.out).toContain(
      `${fix.slice(0, 7)} doesn't apply cleanly on release/0.4: src/a.ts. Port it by hand:`,
    );
    expect(said.out).toContain(`git cherry-pick -x -m 1 ${fix}`);
  });
});

describe('the hotfix lane, further', () => {
  it('chains two pull requests in order, the second building on the first', () => {
    const { app: a, origin } = app();
    const first = mergeToMain(a, 'fix1', { 'src/a.ts': 'a, fixed\n' }, 'Fix a');
    const second = mergeToMain(a, 'fix2', { 'src/a.ts': 'a, fixed twice\n' }, 'Fix a again');
    a.git('push', '-q', 'origin', 'main');
    record(a, {
      pulls: [
        {
          number: 1,
          title: 'Fix a',
          state: 'merged',
          base: 'main',
          head: 'fix1',
          mergeCommit: first,
          labels: [],
        },
        {
          number: 2,
          title: 'Fix a again',
          state: 'merged',
          base: 'main',
          head: 'fix2',
          mergeCommit: second,
          labels: [],
        },
      ],
    });
    expect(cli(a.dir, ['hotfix', '--pr', '1,2', '--record', 'file:record.json', '--yes']).code).toBe(0);
    expect(
      execFileSync('git', ['show', 'marquee/hotfix/release-0.4-1-2:src/a.ts'], {
        cwd: origin,
        encoding: 'utf8',
      }),
    ).toBe('a, fixed twice\n');
    expect(
      execFileSync('git', ['log', '--format=%s', 'release/0.4..marquee/hotfix/release-0.4-1-2'], {
        cwd: origin,
        encoding: 'utf8',
      }),
    ).toBe('Merge pull request from fix2\nMerge pull request from fix1\n');
  });

  it('brings a fix made on the line forward to main, and has nothing to bring once main holds it', () => {
    const { app: a, origin } = app();
    a.git('branch', 'release/0.4');
    a.git('switch', '-q', 'release/0.4');
    const fix = a.commit('Fix b on the line', { 'src/b.ts': 'b, fixed\n' });
    a.git('push', '-q', 'origin', 'release/0.4');
    record(a);
    const planned = cli(a.dir, ['hotfix', '--forward', '--record', 'file:record.json']);
    expect(planned.out).toContain(`${fix.slice(0, 7)} Fix b on the line`);
    expect(cli(a.dir, ['hotfix', '--forward', '--record', 'file:record.json', '--yes']).code).toBe(0);
    const head = `marquee/forward/release-0.4-${fix.slice(0, 7)}`;
    expect(
      execFileSync('git', ['log', '-1', '--format=%B', head], { cwd: origin, encoding: 'utf8' }),
    ).toContain(`(cherry picked from commit ${fix})`);
    a.git('switch', '-q', 'main');
    a.git('fetch', '-q', 'origin');
    a.git('merge', '-q', '--no-ff', `origin/${head}`, '-m', 'Merge the forward-port');
    a.git('push', '-q', 'origin', 'main');
    a.git('switch', '-q', 'release/0.4');
    expect(cli(a.dir, ['hotfix', '--forward', '--record', 'file:record.json']).out).toContain(
      'main already holds every fix on release/0.4.',
    );
  });

  it('moves a {major}.x line cut from an older tag to production, only when nothing on it would be lost', () => {
    const made = repo({
      'package.json': pkg('1.0.0'),
      'marquee.yaml': 'lines:\n  release: release/{major}.x\n',
      'src/a.ts': 'a\n',
    });
    repos.push(made);
    made.write('.git/info/exclude', 'record.json\nrecord.json.assets/\n.marquee/\n');
    made.git('tag', '-a', 'v1.0.0', '-m', 'x');
    made.git('branch', 'release/1.x');
    made.commit('Main moves on', { 'src/a.ts': 'a2\n' });
    made.git('tag', '-a', 'v1.1.0', '-m', 'x');
    const fix = mergeToMain(made, 'fix', { 'src/b.ts': 'b\n' }, 'Fix b');
    writeFileSync(
      join(made.dir, 'record.json'),
      JSON.stringify({
        v: 1,
        releases: [],
        deployments: [
          {
            id: '1',
            environment: 'production',
            ref: 'v1.1.0',
            task: 'marquee:promote',
            payload: {},
            createdAt: '2026-12-01T00:00:00Z',
            creator: 'owner',
            state: 'success',
          },
        ],
        pulls: [
          {
            number: 9,
            title: 'Fix b',
            state: 'merged',
            base: 'main',
            head: 'fix',
            mergeCommit: fix,
            labels: [],
          },
        ],
      }),
    );
    expect(cli(made.dir, ['hotfix', '--pr', '9', '--record', 'file:record.json']).out).toContain(
      'Move release/1.x to v1.1.0: it was cut from an older tag, and every fix on it is in v1.1.0',
    );
    made.git('switch', '-q', 'release/1.x');
    made.commit('A fix only the line has', { 'src/c.ts': 'c\n' });
    made.git('switch', '-q', 'main');
    expect(cli(made.dir, ['hotfix', '--pr', '9', '--record', 'file:record.json']).out).toContain(
      "release/1.x doesn't hold v1.1.0, and it has fixes v1.1.0 lacks",
    );
  });
});
