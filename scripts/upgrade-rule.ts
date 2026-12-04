import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UPGRADE = 'docs/src/content/docs/upgrade/';
const MAJOR = /^\s*['"]?@kurvball\/marquee['"]?\s*:\s*major\s*$/m;

export interface Verdict {
  code: number;
  says: string;
}

export function upgradeRule(root: string, base: string): Verdict {
  const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=AMR', `${base}...HEAD`], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  const majors = changed.filter(
    (file) =>
      /^\.changeset\/[^/]+\.md$/.test(file) &&
      !file.endsWith('README.md') &&
      existsSync(join(root, file)) &&
      MAJOR.test(readFileSync(join(root, file), 'utf8').split('---')[1] ?? ''),
  );
  if (majors.length === 0) return { code: 0, says: 'No major changeset, so no upgrade guide is needed.' };
  if (changed.some((file) => file.startsWith(UPGRADE))) {
    return { code: 0, says: `A major changeset (${majors.join(', ')}) comes with its upgrade-guide entry.` };
  }
  return {
    code: 1,
    says: `${majors.join(', ')} ${majors.length === 1 ? 'is a major change' : 'are major changes'}, and this pull request touches nothing in ${UPGRADE}. Add an entry to the next major's upgrade guide: what changed, its pull request, and "What should I do?".`,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const verdict = upgradeRule(ROOT, process.argv[2] ?? 'origin/main');
  (verdict.code === 0 ? process.stdout : process.stderr).write(`${verdict.says}\n`);
  process.exitCode = verdict.code;
}
