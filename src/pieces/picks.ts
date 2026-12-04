import type { Context } from '../context.ts';
import { MarqueeError } from '../errors.ts';

export interface Pick {
  readonly source: string;
  readonly subject: string;
  readonly merge: boolean;
}

export interface Picked {
  readonly base: string;
  readonly tip: string;
  readonly applied: readonly Pick[];
  readonly already: readonly Pick[];
  readonly conflicts: readonly { source: string; files: readonly string[] }[];
}

function identityOf(ctx: Context, sha: string): Record<string, string> {
  const [an, ae, ad, cn, ce, cd] = ctx.git
    .out(['log', '-1', '--format=%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI', sha])
    .split('\0') as [string, string, string, string, string, string];
  const own = ctx.run('git', ['var', 'GIT_COMMITTER_IDENT'], { cwd: ctx.git.root });
  const committer: Record<string, string> =
    own.status === 0 ? {} : { GIT_COMMITTER_NAME: cn, GIT_COMMITTER_EMAIL: ce };
  return {
    GIT_AUTHOR_NAME: an,
    GIT_AUTHOR_EMAIL: ae,
    GIT_AUTHOR_DATE: ad,
    GIT_COMMITTER_DATE: cd,
    ...committer,
  };
}

export function withTrailer(message: string, source: string): string {
  const text = message.trimEnd();
  const paragraphs = text.split(/\n\s*\n/);
  const last = paragraphs.at(-1) ?? '';
  const trailers =
    paragraphs.length > 1 &&
    last
      .split('\n')
      .every((line) => /^[\w-]+: \S/.test(line) || /^\(cherry picked from commit [0-9a-f]+\)$/.test(line));
  return `${text}${trailers ? '\n' : '\n\n'}(cherry picked from commit ${source})\n`;
}

const treeOf = (ctx: Context, commit: string): string => ctx.git.out(['rev-parse', `${commit}^{tree}`]);

export function pickOnto(ctx: Context, onto: string, picks: readonly Pick[]): Picked {
  const base = ctx.git.out(['rev-parse', `${onto}^{commit}`]);
  let tip = base;
  const applied: Pick[] = [];
  const already: Pick[] = [];
  const conflicts: { source: string; files: string[] }[] = [];
  for (const pick of picks) {
    const ran = ctx.run(
      'git',
      [
        'merge-tree',
        '--write-tree',
        '--name-only',
        '--no-messages',
        `--merge-base=${pick.source}^1`,
        tip,
        pick.source,
      ],
      { cwd: ctx.git.root },
    );
    const [tree, ...files] = ran.stdout.trim().split('\n');
    if (ran.status === 1) {
      conflicts.push({ source: pick.source, files: files.filter(Boolean) });
      continue;
    }
    if (ran.status !== 0) {
      throw new MarqueeError(
        'failed',
        `git merge-tree couldn't pick ${pick.source.slice(0, 12)}: ${ran.stderr.trim() || 'it needs Git 2.40 or later'}`,
      );
    }
    if (tree === treeOf(ctx, tip)) {
      already.push(pick);
      continue;
    }
    const message = withTrailer(ctx.git.out(['log', '-1', '--format=%B', pick.source]), pick.source);
    const made = ctx.run('git', ['commit-tree', tree!, '-p', tip, '-F', '-'], {
      cwd: ctx.git.root,
      input: message,
      env: identityOf(ctx, pick.source),
    });
    if (made.status !== 0) throw new MarqueeError('failed', `git commit-tree failed: ${made.stderr.trim()}`);
    tip = made.stdout.trim();
    applied.push(pick);
  }
  return { base, tip, applied, already, conflicts };
}
