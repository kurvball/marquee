import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function baselineProblems(root: string): string[] {
  const problems: string[] = [];
  if (existsSync(`${root}/ashlar.baseline.json`)) problems.push('ashlar.baseline.json exists.');
  const config = `${root}/ashlar.config.ts`;
  if (existsSync(config) && /baseline/i.test(readFileSync(config, 'utf8'))) {
    problems.push('ashlar.config.ts names a baseline file.');
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = baselineProblems(fileURLToPath(new URL('..', import.meta.url)));
  if (problems.length > 0) {
    process.stderr.write(
      `${problems.join(' ')} Marquee passes every Ashlar rule with no baseline: fix the breaks, and remove the baseline.\n`,
    );
    process.exitCode = 1;
  } else {
    process.stdout.write('No Ashlar baseline: every rule holds at zero.\n');
  }
}
