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

  it('refuses an annotation outside the repository, or a level it does not know, and caps what a report shows', () => {
    const withOne = (annotation: object): boolean =>
      isAnswer({ v: 1, ok: false, summary: 'One finding.', annotations: [annotation] });
    const good = { file: 'src/a.ts', line: 3, level: 'warning', message: 'Look here.' };
    expect(withOne(good)).toBe(true);
    expect(withOne({ file: '.github/workflows/ci.yml', level: 'notice', message: 'The whole file.' })).toBe(
      true,
    );
    expect(
      withOne({ ...good, column: 4, endColumn: 9, id: 'max-lines:src/a.ts', from: 'a newer tool' }),
    ).toBe(true);
    expect(withOne({ ...good, line: 0 })).toBe(false);
    for (const file of [
      '/home/someone/src/a.ts',
      './src/a.ts',
      '../a.ts',
      'src/../a.ts',
      'C:/src/a.ts',
      'src\\a.ts',
    ])
      expect(withOne({ ...good, file }), file).toBe(false);
    expect(withOne({ ...good, level: 'fatal' })).toBe(false);
    expect(withOne({ ...good, title: 'x'.repeat(256) })).toBe(false);
    expect(isAnswer({ v: 1, ok: true, summary: 'A link.', links: [{ title: 'Here', url: 'ftp://x' }] })).toBe(
      false,
    );
    expect(
      isAnswer({
        v: 1,
        ok: true,
        summary: 'A link.',
        links: [{ title: 'Here', url: 'https://x', kind: 'video' }],
      }),
    ).toBe(true);
  });

  it('keeps only the fields Marquee knows when it reads an answer, inside annotations and links too', () => {
    expect(answerOf({ ...(sample('minimal') as object), from: 'a newer tool' })).toEqual({
      ok: true,
      summary: 'Every role renders, and no change to what agents are told goes unannounced.',
    });
    expect(
      answerOf({
        v: 1,
        ok: false,
        summary: 'One finding.',
        annotations: [{ file: 'a.ts', level: 'error', message: 'No.', rawDetails: 'later' }],
        links: [{ title: 'Here', url: 'https://x', kind: 'video', size: 3 }],
        tool: { name: 'ashlar', version: '1.3.0', home: 'later' },
      }),
    ).toEqual({
      ok: false,
      summary: 'One finding.',
      annotations: [{ file: 'a.ts', level: 'error', message: 'No.' }],
      links: [{ title: 'Here', url: 'https://x', kind: 'video' }],
      tool: { name: 'ashlar', version: '1.3.0' },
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

  it("tells an error from a verdict by its exit code, says why an answer that claims v1 is malformed, and reads a tool's own JSON as it is", () => {
    const gate = (code: number, answer: object, extra = '') => {
      const made = project(
        `node -e "console.log(JSON.stringify(${JSON.stringify(answer).replaceAll('"', '\\"')})); process.exit(${code})"${extra}`,
      );
      const said = cli(made.dir, ['check', '--json', '--record', 'file:record.json', '--base', 'base']);
      const value = JSON.parse(said.out) as { gates: { ok: boolean; says: string; summary: string }[] };
      expect(validatorFor('check')(value), JSON.stringify(validatorFor('check').errors)).toBe(true);
      return value.gates[0]!;
    };
    expect(gate(0, { v: 1, ok: false, summary: 'One rose.' })).toMatchObject({
      ok: false,
      says: 'It exited with 0, and its JSON says "ok": false.',
      summary: 'One rose.',
    });
    expect(gate(1, { v: 1, ok: true, summary: 'Fine.' })).toMatchObject({
      ok: false,
      says: 'It exited with 1, though its answer says "ok": true.',
    });
    expect(gate(2, { v: 1, ok: false, summary: 'No config.' })).toMatchObject({
      ok: false,
      says: 'It exited with 2: an error, not a verdict.',
    });
    expect(
      gate(
        2,
        { v: 1, ok: false, error: { code: 'config', says: 'There is no ashlar.config.ts here.' } },
        ' -- --gate',
      ),
    ).toMatchObject({
      ok: false,
      says: 'It exited with 2: an error, not a verdict. There is no ashlar.config.ts here.',
      summary: "Couldn't answer: There is no ashlar.config.ts here.",
    });
    const malformed = gate(0, { v: 1, ok: true, summary: 'x'.repeat(201) });
    expect(malformed.ok).toBe(true);
    expect(malformed.says).toMatch(/^It passed\. Its gate answer doesn't match the contract: `summary` /);
    expect(malformed.summary.length).toBeLessThanOrEqual(200);
    expect(gate(0, { v: 1, ok: true, base: 'main', scenarios: [] })).toMatchObject({
      ok: true,
      says: 'It passed.',
      summary: 'It passed.',
    });
    expect(gate(0, { v: 1, ok: true }).says).toMatch(
      /^It passed\. Its gate answer doesn't match the contract: /,
    );
    expect(gate(0, { v: 1, ok: true, Summary: 'Fine.' }).says).toMatch(
      /^It passed\. Its gate answer doesn't match the contract: /,
    );
    expect(gate(0, { v: 1, ok: true, Summary: 'Fine.', base: 'main' }, ' -- --gate').says).toMatch(
      /^It passed\. Its gate answer doesn't match the contract: /,
    );
  });
});
