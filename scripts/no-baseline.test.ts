import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { baselineProblems } from './no-baseline.ts';

const folders: string[] = [];
const folder = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), 'marquee-baseline-'));
  folders.push(root);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  return root;
};

afterEach(() => {
  for (const root of folders.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Ashlar at zero', () => {
  it('passes with a config and no baseline', () => {
    expect(baselineProblems(folder({ 'ashlar.config.ts': "export default { include: ['src'] };" }))).toEqual(
      [],
    );
  });

  it('fails on a baseline file, or a config that names one elsewhere', () => {
    expect(baselineProblems(folder({ 'ashlar.baseline.json': '{}' }))).toEqual([
      'ashlar.baseline.json exists.',
    ]);
    const named = folder({
      'ashlar.config.ts': "export default { include: ['src'], baseline: 'kept.json' };",
    });
    expect(baselineProblems(named)).toEqual(['ashlar.config.ts names a baseline file.']);
    const quoted = folder({ 'ashlar.config.ts': "export default { 'baseline': 'kept.json' };" });
    expect(baselineProblems(quoted)).toEqual(['ashlar.config.ts names a baseline file.']);
  });
});
