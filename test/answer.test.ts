import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { answerOf } from '../src/pieces/gates.ts';
import { cli, EMPTY, packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const sample = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../schema/v1/samples/answer-${name}.json`, import.meta.url), 'utf8'));

const isAnswer = (value: unknown): boolean => validatorFor('check#/$defs/answer')(value);

describe('the gate answer', () => {
  it('takes ok and one line, and optional details, annotations and links', () => {
    expect(isAnswer({ v: 1, ok: true, summary: 'Nothing rose.' })).toBe(true);
    expect(isAnswer({ v: 1, ok: true, summary: 'Nothing rose.', from: 'a newer tool' })).toBe(true);
    expect(isAnswer({ ok: true, summary: 'Nothing rose.' })).toBe(false);
    expect(isAnswer({ v: 1, ok: true, summary: 'Two\nlines.' })).toBe(false);
    expect(isAnswer({ v: 1, ok: true, summary: '' })).toBe(false);
  });

  it('refuses an annotation that names no line of a file in the repository, or a level it does not know', () => {
    const withOne = (annotation: object): boolean =>
      isAnswer({ v: 1, ok: false, summary: 'One finding.', annotations: [annotation] });
    const good = { file: 'src/a.ts', line: 3, level: 'warning', message: 'Look here.' };
    expect(withOne(good)).toBe(true);
    expect(withOne({ ...good, line: 0 })).toBe(false);
    expect(withOne({ ...good, file: '/home/someone/src/a.ts' })).toBe(false);
    expect(withOne({ ...good, file: 'src\\a.ts' })).toBe(false);
    expect(withOne({ ...good, level: 'fatal' })).toBe(false);
    expect(withOne({ ...good, column: 4 })).toBe(false);
    expect(isAnswer({ v: 1, ok: true, summary: 'A link.', links: [{ title: 'Here', url: 'ftp://x' }] })).toBe(
      false,
    );
  });

  it('keeps only the fields Marquee knows when it reads an answer', () => {
    expect(answerOf({ ...(sample('minimal') as object), from: 'a newer tool' })).toEqual({
      ok: true,
      summary: 'Every role renders, and no change to what agents are told goes unannounced.',
    });
    expect(answerOf({ ok: true, count: 3 })).toBeNull();
  });
});

describe('marquee check, composing answers', () => {
  function project(run: string): Repo {
    const made = repo({
      'package.json': packageJson('1.2.0'),
      'marquee.yaml': `gates:\n  lint: { at: [pr], run: '${run}' }\n`,
      'record.json': EMPTY,
      'answer.json': JSON.stringify(sample('ashlar')),
    });
    repos.push(made);
    made.git('branch', 'base');
    return made;
  }

  it("lifts a gate's answer into its result, and prints its summary", () => {
    const made = project(
      'node -e "process.stdout.write(require(\\"fs\\").readFileSync(\\"answer.json\\", \\"utf8\\")); process.exit(1)"',
    );
    const said = cli(made.dir, ['check', '--json', '--record', 'file:record.json', '--base', 'base']);
    const value = JSON.parse(said.out) as { gates: Record<string, unknown>[] };
    expect(validatorFor('check')(value), JSON.stringify(validatorFor('check').errors)).toBe(true);
    const { json: _json, command: _command, ...lint } = value.gates[0]!;
    const { v: _v, ...answer } = sample('ashlar') as Record<string, unknown>;
    expect(lint).toEqual({ gate: 'lint', says: 'It exited with 1.', exit: 1, ...answer });
    expect(cli(made.dir, ['check', '--record', 'file:record.json', '--base', 'base']).out).toContain(
      'FAIL  lint  2 counts rose, 5 fell\n            It exited with 1.',
    );
  });

  it("keeps Marquee's reading as the summary when a gate prints JSON that isn't an answer", () => {
    const made = project('node -e "console.log(JSON.stringify({ ok: true, count: 3 }))"');
    const said = cli(made.dir, ['check', '--json', '--record', 'file:record.json', '--base', 'base']);
    const gate = (JSON.parse(said.out) as { gates: Record<string, unknown>[] }).gates[0]!;
    expect(gate).toMatchObject({
      ok: true,
      says: 'It passed.',
      summary: 'It passed.',
      json: { ok: true, count: 3 },
    });
    expect(gate).not.toHaveProperty('annotations');
  });
});
