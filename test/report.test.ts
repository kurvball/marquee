import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { annotationOf, MARKER, reportOf } from '../src/pieces/report.ts';
import { cli, EMPTY, packageJson, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const SAMPLE = readFileSync(new URL('../schema/v1/samples/check.json', import.meta.url), 'utf8');

const GATES = [
  {
    gate: 'ashlar',
    ok: false,
    summary: '2 counts rose, 5 fell',
    details: '| Rule | Before | After |\n| --- | ---: | ---: |\n| `max-lines` | 3 | 4 |',
    annotations: [
      { file: 'src/a.ts', line: 12, level: 'error' as const, message: 'Too long.', title: 'max-lines' },
      { file: 'src/b.ts', level: 'warning' as const, message: 'The whole file.' },
    ],
    links: [{ title: 'The rules', url: 'https://ashlar.kurvball.ca/rules/', kind: 'docs' }],
  },
  {
    gate: 'rehearse',
    ok: true,
    summary: '3 scenarios differ, all announced',
    links: [{ title: 'Stage preview', url: 'https://previews.example.com/pr-7/', kind: 'preview' }],
  },
  { gate: 'names', ok: true, summary: 'No reserved names.' },
];

describe('the family report', () => {
  it('leads with the verdict and the previews, then one row per gate, then what failed, opened', () => {
    const report = reportOf(GATES);
    expect(report.ok).toBe(false);
    expect(report.title).toBe('1 of 3 gates fail');
    const lines = report.comment.split('\n');
    expect(lines.slice(0, 9)).toEqual([
      MARKER,
      '## Marquee: 1 of 3 gates fail',
      '',
      '**Previews:** [Stage preview](https://previews.example.com/pr-7/) (rehearse)',
      '',
      '| | Gate | Summary |',
      '| --- | --- | --- |',
      '| ❌ | ashlar | 2 counts rose, 5 fell |',
      '| ✅ | rehearse | 3 scenarios differ, all announced |',
    ]);
    expect(report.comment).toContain('<details open><summary>❌ ashlar: 2 counts rose, 5 fell</summary>');
    expect(report.comment).toContain('[The rules](https://ashlar.kurvball.ca/rules/)');
    expect(reportOf(GATES.slice(1)).title).toBe('Every gate passes (2)');
    const silent = reportOf([
      ...GATES,
      { gate: 'cast', ok: false, exit: 2, summary: "Couldn't answer: no cast.config.ts" },
    ]);
    expect(silent.title).toBe("1 of 4 gates fail, 1 couldn't answer");
    expect(silent.comment).toContain("| ⚠️ | cast | Couldn't answer: no cast.config.ts |");
    expect(
      reportOf([{ gate: 'rehearse', ok: false, exit: 2, summary: "The base didn't come up" }]).title,
    ).toBe("1 of 1 gate couldn't answer");
  });

  it('places annotations as GitHub takes them: levels, whole files on line 1, columns on one line only', () => {
    expect(reportOf(GATES).annotations).toEqual([
      {
        path: 'src/a.ts',
        start_line: 12,
        end_line: 12,
        annotation_level: 'failure',
        message: 'Too long.',
        title: 'max-lines',
      },
      {
        path: 'src/b.ts',
        start_line: 1,
        end_line: 1,
        annotation_level: 'warning',
        message: 'The whole file.',
      },
    ]);
    expect(
      annotationOf({ file: 'a.ts', line: 5, endLine: 3, column: 2, level: 'notice', message: 'm' }),
    ).toEqual({
      path: 'a.ts',
      start_line: 5,
      end_line: 5,
      start_column: 2,
      end_column: 2,
      annotation_level: 'notice',
      message: 'm',
    });
    expect(
      annotationOf({ file: 'a.ts', line: 5, endLine: 9, column: 2, level: 'notice', message: 'm' }),
    ).not.toHaveProperty('start_column');
  });

  it("keeps the comment under GitHub's limit, closing a fence it cuts", () => {
    const long = {
      gate: 'big',
      ok: false,
      summary: 'A lot.',
      details: `\`\`\`text\n${'x'.repeat(80_000)}\n\`\`\``,
    };
    const comment = reportOf([long]).comment;
    expect(comment.length).toBeLessThan(65_000);
    expect(comment).toContain("…shortened here: the check run's annotations hold the rest.");
    expect((comment.match(/```/g) ?? []).length % 2).toBe(0);
  });
});

describe('marquee report', () => {
  it('writes one comment it updates in place, and a check run with the annotations, from what check printed', () => {
    const made = repo({ 'package.json': packageJson('1.0.0'), 'marquee.yaml': '{}\n', 'check.json': SAMPLE });
    repos.push(made);
    made.write('record.json', EMPTY);
    const args = ['report', '--from', 'check.json', '--pr', '7', '--record', 'file:record.json'];
    const planned = cli(made.dir, [...args, '--json'], { GITHUB_REPOSITORY: 'acme/app' });
    expect(validatorFor('plan')(JSON.parse(planned.out))).toBe(true);
    expect(cli(made.dir, [...args, '--yes'], { GITHUB_REPOSITORY: 'acme/app' }).code).toBe(0);
    expect(cli(made.dir, [...args, '--yes'], { GITHUB_REPOSITORY: 'acme/app' }).code).toBe(0);
    const record = JSON.parse(readFileSync(join(made.dir, 'record.json'), 'utf8')) as {
      reports: { pr: number; body: string }[];
      checks: { name: string; ok: boolean; annotations: unknown[]; sha: string }[];
    };
    expect(record.reports).toHaveLength(1);
    expect(record.reports[0]!.body.startsWith(MARKER)).toBe(true);
    expect(record.checks.at(-1)).toMatchObject({
      name: 'Marquee',
      ok: false,
      sha: made.git('rev-parse', 'HEAD'),
    });
    expect(record.checks.at(-1)!.annotations).toHaveLength(2);
  });

  it('runs the gates itself without a ring, a line or a release', () => {
    const made = repo({
      'package.json': packageJson('1.0.0'),
      'marquee.yaml': `gates:\n  tool: { at: [pr], run: "node -e 'console.log(JSON.stringify({ v: 1, ok: true, summary: \\"All good.\\" }))'" }\n`,
    });
    repos.push(made);
    made.write('record.json', EMPTY);
    made.git('branch', 'base');
    const said = cli(made.dir, ['report', '--base', 'base', '--record', 'file:record.json'], {
      GITHUB_REPOSITORY: 'acme/app',
    });
    expect(said.code).toBe(0);
    expect(said.out).toContain('The gates, from marquee check --at pr --base base: Every gate passes (1).');
    expect(said.out).toContain('No pull request is named, so no comment is written: give one with --pr.');
  });
});
