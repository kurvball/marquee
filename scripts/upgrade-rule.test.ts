import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { upgradeRule } from './upgrade-rule.ts';

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function branch(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'marquee-upgrade-'));
  folders.push(root);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], {
      cwd: root,
      encoding: 'utf8',
    });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, 'README.md'), 'start\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'Start');
  git('switch', '-q', '-c', 'change');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'Change');
  return root;
}

const changeset = (level: string) => `---\n'@kurvball/marquee': ${level}\n---\n\nA change.\n`;

describe('the upgrade rule', () => {
  it('passes a pull request with no major changeset', () => {
    expect(upgradeRule(branch({ '.changeset/a.md': changeset('minor') }), 'main').code).toBe(0);
  });

  it('fails a major changeset with no upgrade-guide entry, and passes it with one', () => {
    const without = upgradeRule(branch({ '.changeset/a.md': changeset('major') }), 'main');
    expect(without.code).toBe(1);
    expect(without.says).toContain('docs/src/content/docs/upgrade/');
    const withGuide = branch({
      '.changeset/a.md': changeset('major'),
      'docs/src/content/docs/upgrade/v2.mdx': 'entry\n',
    });
    expect(upgradeRule(withGuide, 'main').code).toBe(0);
  });
});
