import type { Context } from '../context.ts';

export interface Pick {
  readonly source: string;
  readonly subject: string;
  readonly merge: boolean;
}

export interface Picked {
  readonly tip: string;
  readonly conflicts: readonly { source: string; files: readonly string[] }[];
}

function authorEnv(ctx: Context, sha: string): Record<string, string> {
  const [name, email, date] = ctx.git.out(['log', '-1', '--format=%an%x00%ae%x00%aI', sha]).split('\0') as [
    string,
    string,
    string,
  ];
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date };
}

export function pickOnto(ctx: Context, onto: string, picks: readonly Pick[]): Picked {
  let tip = ctx.git.out(['rev-parse', `${onto}^{commit}`]);
  const conflicts: { source: string; files: string[] }[] = [];
  for (const pick of picks) {
    const parent = `${pick.source}^1`;
    const ran = ctx.run(
      'git',
      [
        'merge-tree',
        '--write-tree',
        '--name-only',
        '--no-messages',
        `--merge-base=${parent}`,
        tip,
        pick.source,
      ],
      { cwd: ctx.git.root },
    );
    const [tree, ...files] = ran.stdout.trim().split('\n');
    if (ran.status !== 0) {
      conflicts.push({ source: pick.source, files: files.filter(Boolean) });
      continue;
    }
    const message = `${ctx.git.out(['log', '-1', '--format=%B', pick.source]).trimEnd()}\n\n(cherry picked from commit ${pick.source})\n`;
    const made = ctx.run('git', ['commit-tree', tree!, '-p', tip, '-F', '-'], {
      cwd: ctx.git.root,
      input: message,
      env: authorEnv(ctx, pick.source),
    });
    if (made.status !== 0) throw new Error(`git commit-tree failed: ${made.stderr.trim()}`);
    tip = made.stdout.trim();
  }
  return { tip, conflicts };
}
