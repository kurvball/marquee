import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cli, type Repo } from './helpers.ts';
import { app, mergeToMain, pull, record } from './lane.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const RECORD = ['--record', 'file:record.json'];
const inOrigin = (origin: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd: origin, encoding: 'utf8' });
const pullsOf = (r: Repo): { number: number; head: string }[] =>
  (
    JSON.parse(readFileSync(join(r.dir, 'record.json'), 'utf8')) as {
      pulls: { number: number; head: string }[];
    }
  ).pulls;

describe('what the hotfix lane picks', () => {
  it('picks each commit of a rebased pull request, and a squashed one as one commit', () => {
    const { app: a, origin } = app(repos);
    a.commit('Pending work', { 'src/b.ts': 'b, pending\n' });
    a.commit('Fix a, part one', { 'src/a.ts': 'a1\n' });
    const rebased = a.commit('Fix a, part two', { 'src/a.ts': 'a2\n' });
    const squashed = a.commit('Fix c (#6)', { 'src/c.ts': 'c\n' });
    a.git('push', '-q', 'origin', 'main');
    record(a, {
      pulls: [
        pull(5, 'Fix a', rebased, { commits: ['Fix a, part one', 'Fix a, part two'] }),
        pull(6, 'Fix c', squashed, { commits: ['Start on c', 'Finish c'] }),
      ],
    });
    expect(cli(a.dir, ['hotfix', '--pr', '5,6', ...RECORD, '--yes']).code).toBe(0);
    const head = 'marquee/hotfix/release-0.4-5-6';
    expect(inOrigin(origin, 'log', '--format=%s', `release/0.4..${head}`)).toBe(
      'Fix c (#6)\nFix a, part two\nFix a, part one\n',
    );
    expect(inOrigin(origin, 'show', `${head}:src/b.ts`)).toBe('b\n');
  });

  it('reuses its branch and pull request when run again, and has nothing to pick once the line holds the fix', () => {
    const { app: a, origin } = app(repos);
    const fix = mergeToMain(a, 'fix', { 'src/a.ts': 'a, fixed\n' }, 'Fix a');
    a.git('push', '-q', 'origin', 'main');
    record(a, { pulls: [pull(12, 'Fix a', fix)] });
    expect(cli(a.dir, ['hotfix', '--pr', '12', ...RECORD, '--yes']).code).toBe(0);
    const head = 'marquee/hotfix/release-0.4-12';
    const pushed = inOrigin(origin, 'rev-parse', head);
    a.git('fetch', '-q', 'origin');
    const again = cli(a.dir, ['hotfix', '--pr', '12', ...RECORD, '--yes']);
    expect(again.code).toBe(0);
    expect(again.out).toContain(`Keep #13, already open from ${head} into release/0.4`);
    expect(again.out).not.toContain('Push the picks');
    expect(inOrigin(origin, 'rev-parse', head)).toBe(pushed);
    expect(pullsOf(a).map((each) => each.number)).toEqual([12, 13]);
    a.git('push', '-q', 'origin', `${pushed.trim()}:refs/heads/release/0.4`);
    a.git('fetch', '-q', 'origin');
    const done = cli(a.dir, ['hotfix', '--pr', '12', ...RECORD]);
    expect(done.code).toBe(0);
    expect(done.out).toContain('release/0.4 already holds every fix asked for: there is nothing to pick.');
  });

  it('refuses a commit that is not on main, and any pick when fixes land on the line first', () => {
    const { app: a } = app(repos);
    a.git('switch', '-q', '-c', 'side');
    const side = a.commit('Only on a side branch', { 'src/a.ts': 'side\n' });
    a.git('switch', '-q', 'main');
    record(a);
    const refused = cli(a.dir, ['hotfix', '--commit', side, ...RECORD]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain(`${side.slice(0, 12)} isn't on main; a hotfix picks from main.`);
    expect(refused.out).not.toContain('The fix: .');
    const fix = a.commit('Fix a', { 'src/a.ts': 'a, fixed\n' });
    a.commit('Fixes land on the line', {
      'marquee.yaml': "lines:\n  release: 'release/{major}.{minor}'\n  fix-lands: line\n",
    });
    const line = cli(a.dir, ['hotfix', '--commit', fix, ...RECORD]);
    expect(line.code).toBe(1);
    expect(line.out).toContain('lands fixes on the line first (lines.fix-lands: line)');
  });

  it('replaces its own branch when the line moves, and refuses to replace one someone pushed to', () => {
    const { app: a, origin } = app(repos);
    const fix = mergeToMain(a, 'fix', { 'src/a.ts': 'a, fixed\n' }, 'Fix a');
    a.git('push', '-q', 'origin', 'main');
    record(a, { pulls: [pull(12, 'Fix a', fix)] });
    expect(cli(a.dir, ['hotfix', '--pr', '12', ...RECORD, '--yes']).code).toBe(0);
    const head = 'marquee/hotfix/release-0.4-12';
    const onLine = (message: string, files: Record<string, string>): void => {
      a.git('fetch', '-q', 'origin');
      a.git('switch', '-q', '-C', 'line', 'origin/release/0.4');
      a.commit(message, files);
      a.git('push', '-q', 'origin', 'line:release/0.4');
      a.git('switch', '-q', 'main');
      a.git('fetch', '-q', 'origin');
    };
    onLine('Another fix on the line', { 'src/c.ts': 'c\n' });
    const again = cli(a.dir, ['hotfix', '--pr', '12', ...RECORD, '--yes']);
    expect(again.code).toBe(0);
    expect(again.out).toContain(`Push the picks as ${head}, replacing what an earlier run pushed there`);
    expect(inOrigin(origin, 'show', `${head}:src/c.ts`)).toBe('c\n');
    a.git('fetch', '-q', 'origin');
    a.git('switch', '-q', '-c', 'theirs', `origin/${head}`);
    a.commit('A fixup pushed by hand', { 'src/b.ts': 'b, by hand\n' });
    a.git('push', '-q', 'origin', `theirs:${head}`);
    a.git('switch', '-q', 'main');
    onLine('A third fix on the line', { 'src/d.ts': 'd\n' });
    const refused = cli(a.dir, ['hotfix', '--pr', '12', ...RECORD, '--yes']);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('"A fixup pushed by hand", which no run of marquee hotfix made');
    expect(inOrigin(origin, 'log', '-1', '--format=%s', head)).toBe('A fixup pushed by hand\n');
  });

  it('refuses a pull request that looks rebased but whose commits it cannot match', () => {
    const { app: a } = app(repos);
    a.commit('Unrelated work', { 'src/b.ts': 'b2\n' });
    const last = a.commit('Fix a, part two', { 'src/a.ts': 'a2\n' });
    record(a, { pulls: [pull(7, 'Fix a', last, { commits: ['Fix a, part one', 'Fix a, part two'] })] });
    const refused = cli(a.dir, ['hotfix', '--pr', '7', ...RECORD]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('#7 looks rebased onto main, but the 2 commits ending at');
  });
});
