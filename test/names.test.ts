import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { guard, hashOf, piecesOf, placesIn } from '../src/pieces/names.ts';

const RESERVED = new Set([hashOf('quokka')]);
const folders: string[] = [];

interface Repository {
  root: string;
  git: (...args: string[]) => string;
  commit: (files: Record<string, string | null>, message: string) => string;
}

function repository(): Repository {
  const root = mkdtempSync(join(tmpdir(), 'marquee-names-'));
  folders.push(root);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (files: Record<string, string | null>, message: string) => {
    for (const [file, text] of Object.entries(files)) {
      if (text === null) unlinkSync(join(root, file));
      else writeFileSync(join(root, file), text);
    }
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  return { root, git, commit };
}

function event(root: string, value: unknown): string {
  const path = join(root, '..', `${root.split('/').at(-1)}-event.json`);
  writeFileSync(path, JSON.stringify(value));
  folders.push(path);
  return path;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe('the private-names guard', () => {
  it('finds a reserved word in any case, by line and column, and not inside a longer word', () => {
    expect(placesIn({ where: 'a.md', text: 'fine\nthe Quokka harness\nquokkaland' }, RESERVED)).toEqual([
      'a.md:2:5',
    ]);
  });

  it('finds it in identifiers, plurals, numbers and accented spellings', () => {
    const forms = ['quokka_run', 'quokkaRun', 'QUOKKA_HOME', 'quokka2', 'quokkas', 'quökka', 'RunQuokka'];
    for (const form of forms) expect(placesIn({ where: 'x', text: form }, RESERVED), form).toEqual(['x:1:1']);
    expect(piecesOf('quokkaRun')).toEqual(expect.arrayContaining(['quokka', 'Run']));
  });

  it('checks every tracked file and path, and never prints the word it found', () => {
    const { root, commit } = repository();
    commit({ 'quokka.md': 'clean\n', 'b.md': 'a QUOKKA\n' }, 'Clean');
    const said = guard([], { root, reserved: RESERVED });
    expect(said.code).toBe(1);
    expect(said.err).toContain('quokka.md (its path):1:1 uses a name reserved');
    expect(said.err).toContain('b.md:1:3 uses a name reserved');
    expect(said.err).not.toMatch(/quokka uses/i);
  });

  it('checks the title, body, branch and commits of a pull request event', () => {
    const { root, commit } = repository();
    const base = commit({ 'a.md': 'clean\n' }, 'Start');
    const head = commit({ 'b.md': 'clean\n' }, 'Rename the quokka module');
    const pull_request = {
      title: 'A quokka title',
      body: 'Line one\nline two names quokka',
      head: { ref: 'quokka/branch', sha: head },
      base: { sha: base },
    };
    const said = guard(['--event'], { root, reserved: RESERVED, eventPath: event(root, { pull_request }) });
    expect(said.code).toBe(1);
    expect(said.err).toContain('pull request title:1:3');
    expect(said.err).toContain('pull request body:2:16');
    expect(said.err).toContain('branch name:1:1');
    expect(said.err).toMatch(/commit [0-9a-f]{7} message:1:12/);
  });

  it('reads a pull request’s commits when its base has moved ahead and its own branch is fetched', () => {
    const { root, commit, git } = repository();
    const start = commit({ 'a.md': 'clean\n' }, 'Start');
    git('switch', '-q', '-c', 'topic');
    const head = commit({ 'b.md': 'the quokka line\n' }, 'Work on the quokka');
    git('update-ref', 'refs/remotes/origin/topic', head);
    git('switch', '-q', 'main');
    const base = commit({ 'c.md': 'clean\n' }, 'Main moves on');
    git('update-ref', 'refs/remotes/origin/main', base);
    expect(git('merge-base', base, head)).toBe(start);
    const pull_request = {
      title: 'Clean',
      body: 'Clean',
      head: { ref: 'topic', sha: head },
      base: { sha: base },
    };
    const said = guard(['--event'], { root, reserved: RESERVED, eventPath: event(root, { pull_request }) });
    expect(said.code).toBe(1);
    expect(said.err).toMatch(/commit [0-9a-f]{7} message:1:13/);
    expect(said.err).toMatch(/commit [0-9a-f]{7} adds to b\.md:1:5/);
    const clean = guard(['--event'], { root, reserved: new Set(), eventPath: event(root, { pull_request }) });
    expect(clean.out).toContain('from 1 commits');
  });

  it('fails a pull request whose commits it cannot read, rather than passing it', () => {
    const { root, commit } = repository();
    const head = commit({ 'a.md': 'clean\n' }, 'Start');
    const pull_request = {
      title: 'Clean',
      body: 'Clean',
      head: { ref: 'main', sha: head },
      base: { sha: head },
    };
    const eventPath = event(root, { pull_request });
    expect(() => guard(['--event'], { root, reserved: RESERVED, eventPath })).toThrow(/held none/);
  });

  it('finds a word a commit added and a later commit removed, which the files no longer show', () => {
    const { root, commit } = repository();
    const base = commit({ 'a.md': 'clean\n' }, 'Start');
    commit({ 'a.md': 'clean\nthe quokka line\n' }, 'Add a line');
    const head = commit({ 'a.md': 'clean\n' }, 'Remove it again');
    expect(guard([], { root, reserved: RESERVED }).code).toBe(0);
    const said = guard(['--commits', `${base}..${head}`], { root, reserved: RESERVED });
    expect(said.code).toBe(1);
    expect(said.err).toMatch(/commit [0-9a-f]{7} adds to a\.md:1:5/);
    expect(guard(['--history'], { root, reserved: RESERVED }).code).toBe(1);
  });

  it('checks the pushed commits of a push, and every new commit of a new branch', () => {
    const { root, commit } = repository();
    const before = commit({ 'a.md': 'clean\n' }, 'Start');
    commit({ 'b.md': 'clean\n' }, 'A quokka message');
    const after = commit({ 'c.md': 'clean\n' }, 'Clean message');
    const push = (from: string) =>
      guard(['--event'], {
        root,
        reserved: RESERVED,
        eventPath: event(root, { before: from, after, ref: 'refs/heads/main' }),
      });
    expect(push(before).code).toBe(1);
    expect(push('0'.repeat(40)).code).toBe(1);
    expect(push('1234567890123456789012345678901234567890').code).toBe(1);
  });

  it('checks the commits against the default branch when the event has neither a pull request nor a push', () => {
    const { root, commit, git } = repository();
    commit({ 'a.md': 'clean\n' }, 'Start');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit({ 'b.md': 'clean\n' }, 'The quokka version');
    const eventPath = event(root, { repository: { default_branch: 'main' } });
    expect(guard(['--event'], { root, reserved: RESERVED, eventPath }).code).toBe(1);
  });

  it('says when there is nothing to check, rather than a pass', () => {
    const { root, commit } = repository();
    const head = commit({ 'a.md': 'clean\n' }, 'Start');
    expect(guard(['--commits', `${head}..${head}`], { root, reserved: RESERVED }).out).toContain(
      'Nothing to check',
    );
  });

  it('checks text given on standard input', () => {
    expect(guard(['--stdin'], { root: '.', reserved: RESERVED, stdin: () => 'a quokka' }).code).toBe(1);
    expect(guard(['--stdin'], { root: '.', reserved: RESERVED, stdin: () => 'clean' }).code).toBe(0);
  });

  it('refuses an option it does not know', () => {
    expect(guard(['--nope'], { root: '.', reserved: RESERVED }).code).toBe(2);
  });

  it('runs as the commit-msg hook, and refuses a message with a reserved name', () => {
    const { root } = repository();
    const message = join(root, 'MESSAGE');
    writeFileSync(message, 'A quokka commit\n');
    const top = join(import.meta.dirname, '..');
    const hook = join(top, 'scripts', 'hooks', 'commit-msg');
    const run = () =>
      execFileSync(hook, [message], {
        cwd: top,
        env: { ...process.env, MARQUEE_NAMES_EXTRA: hashOf('quokka') },
        stdio: 'pipe',
      });
    expect(run).toThrow();
    writeFileSync(message, 'A clean commit\n');
    expect(run).not.toThrow();
  });
});

describe('a range git does not know', () => {
  it('is a usage error that says what to give instead', () => {
    const { root } = repository();
    expect(guard(['--commits', 'HEAD~40..HEAD'], { root, reserved: RESERVED })).toEqual({
      code: 2,
      out: '',
      err: "git can't read the commits in HEAD~40..HEAD: give a range it knows, such as origin/main..HEAD.\n",
    });
  });
});
