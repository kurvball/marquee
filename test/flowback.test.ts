import { afterEach, describe, expect, it } from 'vitest';
import { contextFor } from '../src/context.ts';
import { missingFixes } from '../src/pieces/flowback.ts';
import { EMPTY, packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

function lib(): Repo {
  const made = repo({
    'package.json': packageJson('1.0.0'),
    'marquee.yaml': 'lines:\n  release: release/{major}.x\n',
    'record.json': EMPTY,
    'a.txt': 'a\n',
    'b.txt': 'b\n',
  });
  repos.push(made);
  made.git('tag', '-a', 'v1.0.0', '-m', 'x');
  made.git('branch', 'release/1.x');
  return made;
}

const lost = (r: Repo, candidate: string, release: string): string[] =>
  missingFixes(contextFor({ cwd: r.dir, record: 'file:record.json', env: {} }), candidate, release).map(
    (each) => each.subject,
  );

function onLine(r: Repo, message: string, files: Record<string, string>): string {
  r.git('switch', '-q', 'release/1.x');
  const sha = r.commit(message, files);
  r.git('switch', '-q', 'main');
  return sha;
}

describe('the flow-back gate', () => {
  it('finds a fix on the line that main lacks, and skips version commits', () => {
    const r = lib();
    onLine(r, 'Fix a', { 'a.txt': 'a, fixed\n' });
    onLine(r, 'Version Packages (release/1.x)', { 'package.json': packageJson('1.0.1') });
    expect(lost(r, 'main', 'release/1.x')).toEqual(['Fix a']);
  });

  it('takes a pick with -x, even one whose conflicts changed its patch', () => {
    const r = lib();
    const fix = onLine(r, 'Fix a', { 'a.txt': 'a, fixed\n' });
    r.commit('Rework a', { 'a.txt': 'a, reworked\n' });
    r.commit(`Fix a, by hand\n\n(cherry picked from commit ${fix})`, { 'a.txt': 'a, reworked and fixed\n' });
    expect(lost(r, 'main', 'release/1.x')).toEqual([]);
  });

  it('takes the same patch without a trailer, and a Marquee-Not-Needed trailer', () => {
    const r = lib();
    onLine(r, 'Fix a', { 'a.txt': 'a, fixed\n' });
    const other = onLine(r, 'Fix b', { 'b.txt': 'b, fixed\n' });
    r.commit('Fix a too', { 'a.txt': 'a, fixed\n' });
    expect(lost(r, 'main', 'release/1.x')).toEqual(['Fix b']);
    r.commit(`Leave b alone\n\nMarquee-Not-Needed: ${other.slice(0, 12)}`);
    expect(lost(r, 'main', 'release/1.x')).toEqual([]);
  });

  it('counts a merged pull request as one fix, picked as a whole with -m 1', () => {
    const r = lib();
    r.git('switch', '-q', '-c', 'fix', 'release/1.x');
    r.commit('Fix a, part one', { 'a.txt': 'a1\n' });
    r.commit('Fix a, part two', { 'a.txt': 'a2\n' });
    r.git('switch', '-q', 'release/1.x');
    r.git('merge', '-q', '--no-ff', 'fix', '-m', 'Merge pull request #5 from fix');
    const merge = r.git('rev-parse', 'HEAD');
    r.git('switch', '-q', 'main');
    expect(lost(r, 'main', 'release/1.x')).toEqual(['Merge pull request #5 from fix']);
    r.commit(`Merge pull request #5 from fix\n\n(cherry picked from commit ${merge})`, { 'a.txt': 'a2\n' });
    expect(lost(r, 'main', 'release/1.x')).toEqual([]);
  });

  it('has nothing to say when the release already holds the other', () => {
    const r = lib();
    r.commit('Main moves on', { 'b.txt': 'b2\n' });
    expect(lost(r, 'main', 'v1.0.0')).toEqual([]);
  });
});
