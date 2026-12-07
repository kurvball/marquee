import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/args.ts';
import type { Config } from '../src/config/types.ts';
import { distTagFor } from '../src/context.ts';
import { carryOut, jsonOf, textOf, type Plan } from '../src/plan.ts';
import { fill, quote } from '../src/shell.ts';
import {
  bumped,
  compareVersions,
  formatVersion,
  lineFor,
  linePattern,
  parseVersion,
  tagFor,
  versionOfTag,
} from '../src/semver.ts';

const v = (text: string) => parseVersion(text)!;

describe('dist-tags', () => {
  it("names a line's dist-tag after the line, never as something npm reads as a range", () => {
    const config = { lines: { main: 'main' } } as Config;
    expect(distTagFor(config, 'main')).toBe('latest');
    expect(distTagFor(config, 'release/1.x')).toBe('release-1.x');
    expect(distTagFor(config, 'release/0.4')).toBe('release-0.4');
    expect(distTagFor(config, '1.x')).toBe('release-1.x');
    expect(distTagFor(config, 'v2')).toBe('release-v2');
    expect(distTagFor(config, 'x.4')).toBe('release-x.4');
  });
});

describe('versions', () => {
  it('orders releases, with a pre-release before its release', () => {
    const sorted = ['1.10.0', '1.2.0', '1.2.0-beta.2', '1.2.0-beta.10', '0.9.9', '2.0.0']
      .map(v)
      .sort(compareVersions);
    expect(sorted.map(formatVersion)).toEqual([
      '0.9.9',
      '1.2.0-beta.2',
      '1.2.0-beta.10',
      '1.2.0',
      '1.10.0',
      '2.0.0',
    ]);
  });

  it('bumps and refuses what is not a version', () => {
    expect(formatVersion(bumped(v('1.2.3'), 'minor'))).toBe('1.3.0');
    expect(formatVersion(bumped(v('1.2.3'), 'major'))).toBe('2.0.0');
    expect(parseVersion('1.2')).toBeNull();
    expect(parseVersion('01.2.3')).toBeNull();
  });

  it('turns versions into tags and lines, and back', () => {
    expect(tagFor('v{version}', '1.2.0')).toBe('v1.2.0');
    expect(versionOfTag('v{version}', 'v1.2.0')).toEqual(v('1.2.0'));
    expect(versionOfTag('app-{version}', 'v1.2.0')).toBeNull();
    expect(lineFor('release/{major}.x', v('1.4.2'))).toBe('release/1.x');
    expect(lineFor('release/{major}.{minor}', v('0.4.2'))).toBe('release/0.4');
    expect(linePattern('release/{major}.{minor}').test('release/0.4')).toBe(true);
    expect(linePattern('release/{major}.x').test('release/1.4')).toBe(false);
  });
});

describe('arguments', () => {
  it('reads positionals, flags and values', () => {
    const parsed = parseArgs(
      ['production', '--release', 'v1.0.0', '--json', '--record=file:r.json'],
      ['release', 'record'],
      ['json'],
    );
    expect(parsed.positional).toEqual(['production']);
    expect([...parsed.flags]).toEqual(['json']);
    expect(Object.fromEntries(parsed.values)).toEqual({ release: 'v1.0.0', record: 'file:r.json' });
  });

  it('refuses an unknown option, a missing value and a value on a flag', () => {
    expect(() => parseArgs(['--nope'], [], [])).toThrow("marquee doesn't know the option --nope.");
    expect(() => parseArgs(['--release'], ['release'], [])).toThrow('--release takes a value.');
    expect(() => parseArgs(['--release', '--json'], ['release'], ['json'])).toThrow(
      '--release takes a value.',
    );
    expect(() => parseArgs(['--json=yes'], [], ['json'])).toThrow('--json takes no value.');
    expect(() => parseArgs(['-x'], [], [])).toThrow(
      "marquee's options start with two dashes: -x isn't one of them.",
    );
  });
});

describe('commands', () => {
  it('quote what a shell would split, and fill only known placeholders', () => {
    expect(quote('v1.2.0')).toBe('v1.2.0');
    expect(quote("it's here")).toBe(`'it'\\''s here'`);
    expect(
      fill('rehearse compare --base {production} --head {tag} {other}', { production: 'v1.0.0', tag: 'a b' }),
    ).toBe("rehearse compare --base v1.0.0 --head 'a b' {other}");
  });
});

describe('a plan', () => {
  const done: string[] = [];
  const plan = (refusals: Plan['refusals'] = []): Plan => ({
    command: 'test',
    says: ['Two steps.'],
    facts: { ring: 'production' },
    refusals,
    steps: [
      {
        piece: 'one',
        does: 'Do one',
        run: ['git', 'push', 'origin', 'v1.0.0'],
        act: () => (done.push('one'), 'pushed'),
      },
      {
        piece: 'two',
        does: 'Do two',
        call: 'POST repos/a/b/deployments',
        act: () => (done.push('two'), undefined),
      },
    ],
  });

  it('does nothing without --yes, and prints each step with its command', () => {
    const carried = carryOut(plan(), false);
    expect(done).toEqual([]);
    expect(carried.outcome).toBe('planned');
    expect(textOf(carried)).toBe(
      'Two steps.\n\n 1. Do one\n    git push origin v1.0.0\n 2. Do two\n    POST repos/a/b/deployments\n\nNothing was done. Run again with --yes to do it.\n',
    );
  });

  it('runs its own steps in order with --yes', () => {
    done.length = 0;
    const carried = carryOut(plan(), true);
    expect(done).toEqual(['one', 'two']);
    expect(jsonOf(carried)).toMatchObject({
      ok: true,
      outcome: 'done',
      steps: [{ done: true, result: 'pushed' }, { done: true }],
    });
  });

  it('indents each line of a step that says more than one', () => {
    const carried = carryOut(
      { ...plan(), steps: [{ piece: 'npm', does: 'Publish', act: () => 'npm notice one\n+ @a/b@1.0.0' }] },
      true,
    );
    expect(textOf(carried)).toContain(' 1. Publish  (done)\n    npm notice one\n    + @a/b@1.0.0\n');
  });

  it('does nothing when a gate refuses, even with --yes', () => {
    done.length = 0;
    const carried = carryOut(plan([{ gate: 'approval', says: '@x is not an approver.' }]), true);
    expect(done).toEqual([]);
    expect(carried.outcome).toBe('refused');
    expect(textOf(carried)).toContain('Refused:\n  approval: @x is not an approver.');
  });

  it('skips a step whose switch is off, and refuses a step that can do nothing', () => {
    const skipping: Plan = {
      ...plan(),
      steps: [{ piece: 'npm', does: 'Publish', skip: 'the NPM_PUBLISH switch is off' }],
    };
    const carried = carryOut(skipping, true);
    expect(carried.outcome).toBe('done');
    expect(carried.steps[0]).toMatchObject({
      done: false,
      skipped: true,
      note: 'Skipped: the NPM_PUBLISH switch is off.',
    });
    expect(textOf(carried)).toContain(' 1. Publish  (skipped)');
    const empty = carryOut({ ...plan(), steps: [{ piece: 'x', does: 'Nothing' }] }, true);
    expect(empty.outcome).toBe('failed');
    expect(empty.error).toBe('Step 1 failed: "Nothing" has nothing it can do in this version.');
  });

  it('stops at a failing step and runs nothing after it', () => {
    done.length = 0;
    const failing: Plan = {
      ...plan(),
      steps: [
        {
          piece: 'one',
          does: 'Fail',
          act: () => {
            throw new Error('no network');
          },
        },
        ...plan().steps,
      ],
    };
    const carried = carryOut(failing, true);
    expect(done).toEqual([]);
    expect(carried.outcome).toBe('failed');
    expect(carried.error).toBe('Step 1 failed: no network');
    expect(textOf(carried)).toContain('Step 1 failed: no network The steps after it were not run.');
  });
});

describe('the told diff', () => {
  it('keys list items by id, and by place when two share one', async () => {
    const { jsonDiff } = await import('../src/pieces/jsondiff.ts');
    expect(
      jsonDiff(
        {
          roles: [
            { id: 'a', v: 1 },
            { id: 'a', v: 2 },
          ],
        },
        {
          roles: [
            { id: 'a', v: 1 },
            { id: 'a', v: 3 },
          ],
        },
      ).changed,
    ).toEqual([{ path: 'roles[1].v', from: 2, to: 3 }]);
  });
});
