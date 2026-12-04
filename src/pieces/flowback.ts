import type { Context } from '../context.ts';
import { environmentOf, lineBranches, lineOf, liveIn } from '../rings.ts';

export interface Missing {
  readonly sha: string;
  readonly subject: string;
  readonly from: string;
}

export interface Commit {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly subject: string;
  readonly body: string;
}

const PICKED = /\(cherry picked from commit ([0-9a-f]{7,40})\)/g;
const PORTED = /^Marquee-Ported: ([0-9a-f]{7,40})/gm;
const NOT_NEEDED = /^Marquee-Not-Needed: ([0-9a-f]{7,40})(?:[ \t]+(.*))?$/gm;

const isVersionCommit = (subject: string): boolean => subject.startsWith('Version Packages');

export function commitsIn(ctx: Context, args: readonly string[]): Commit[] {
  return ctx.git
    .out(['log', '--format=%H%x00%P%x00%s%x00%B%x1e', ...args])
    .split('\x1e')
    .map((each) => each.replace(/^\n/, ''))
    .filter(Boolean)
    .map((each) => {
      const [sha, parents, subject, body] = each.split('\0') as [string, string, string, string];
      return { sha, parents: parents.split(' ').filter(Boolean), subject, body };
    });
}

export function notNeeded(commits: readonly Commit[]): { sha: string; why: string; in: string }[] {
  return commits.flatMap((commit) =>
    [...commit.body.matchAll(NOT_NEEDED)].map((match) => ({
      sha: match[1]!,
      why: (match[2] ?? '').trim(),
      in: commit.sha,
    })),
  );
}

export function missingFixes(ctx: Context, candidate: string, release: string): Missing[] {
  if (ctx.git.isAncestor(release, candidate)) return [];
  const base = ctx.git.out(['merge-base', candidate, release]);
  const full = new Map<string, string | null>();
  const resolve = (sha: string): string | null => {
    if (!full.has(sha)) {
      const ran = ctx.run('git', ['rev-parse', '-q', '--verify', `${sha}^{commit}`], { cwd: ctx.git.root });
      full.set(sha, ran.status === 0 ? ran.stdout.trim() : null);
    }
    return full.get(sha)!;
  };
  const inCandidate = new Set(ctx.git.lines(['rev-list', candidate]));
  const named = new Set<string>();
  for (const commit of commitsIn(ctx, [`${base}..${candidate}`])) {
    for (const pattern of [PICKED, PORTED, NOT_NEEDED]) {
      for (const match of commit.body.matchAll(pattern)) {
        const resolved = resolve(match[1]!);
        if (resolved) named.add(resolved);
      }
    }
  }
  const same = new Set(
    ctx.git
      .lines(['cherry', candidate, release, base])
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2)),
  );
  const onRelease = new Map(
    commitsIn(ctx, [`${candidate}..${release}`]).map((commit) => [commit.sha, commit]),
  );
  const covered = (sha: string): boolean => {
    if (inCandidate.has(sha) || named.has(sha) || same.has(sha)) return true;
    const picked = [...(onRelease.get(sha)?.body ?? '').matchAll(PICKED)].map((match) => resolve(match[1]!));
    return picked.length > 0 && picked.every((each) => each !== null && inCandidate.has(each));
  };
  const missing: Missing[] = [];
  for (const sha of ctx.git.lines(['rev-list', '--first-parent', `${candidate}..${release}`])) {
    const commit = onRelease.get(sha)!;
    if (isVersionCommit(commit.subject)) continue;
    if (commit.parents.length > 1) {
      if (named.has(sha)) continue;
      const brought = commit.parents
        .slice(1)
        .flatMap((parent) => ctx.git.lines(['rev-list', '--no-merges', `${commit.parents[0]}..${parent}`]))
        .filter((each) => !isVersionCommit(onRelease.get(each)?.subject ?? ''));
      if (brought.every(covered)) continue;
    } else if (covered(sha)) {
      continue;
    }
    missing.push({ sha, subject: commit.subject, from: release });
  }
  return missing;
}

export function flowBackRefusals(
  ctx: Context,
  candidate: string,
  line: string,
): { gate: string; says: string }[] {
  const main = line === ctx.config.lines.main;
  const lines = [ctx.config.lines.main, ...lineBranches(ctx).map((each) => each.name)];
  const seen = new Set<string>();
  const refusals: { gate: string; says: string }[] = [];
  for (const ring of ctx.config.rings) {
    for (const each of main ? lines : [line]) {
      const environment = environmentOf(ctx.config, ring, each);
      if (seen.has(environment)) continue;
      seen.add(environment);
      const live = liveIn(ctx, environment);
      if (!live || !ctx.git.exists(live.ref) || live.ref === candidate) continue;
      if (!main && lineOf(ctx, live.ref) !== line) continue;
      for (const lost of missingFixes(ctx, candidate, live.ref)) {
        refusals.push({
          gate: 'flow-back',
          says: `${lost.sha.slice(0, 7)} "${lost.subject}" is in ${live.ref}, which ${environment} runs, and not in this release. Port it here, or mark it with a "Marquee-Not-Needed: ${lost.sha.slice(0, 12)} <why>" trailer.`,
        });
      }
    }
  }
  return refusals;
}
