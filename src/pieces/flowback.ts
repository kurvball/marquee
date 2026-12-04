import type { Context } from '../context.ts';
import { environmentOf, lineBranches, lineOf, liveIn } from '../rings.ts';

export interface Missing {
  readonly sha: string;
  readonly subject: string;
  readonly from: string;
}

const TRAILERS = [
  /\(cherry picked from commit ([0-9a-f]{7,40})\)/g,
  /^Marquee-Ported: ([0-9a-f]{7,40})/gm,
  /^Marquee-Not-Needed: ([0-9a-f]{7,40})/gm,
];

const isVersionCommit = (subject: string): boolean => subject.startsWith('Version Packages');

export function missingFixes(ctx: Context, candidate: string, release: string): Missing[] {
  if (ctx.git.isAncestor(release, candidate)) return [];
  const base = ctx.git.out(['merge-base', candidate, release]);
  const full = (sha: string): string | null => {
    const ran = ctx.run('git', ['rev-parse', '-q', '--verify', `${sha}^{commit}`], { cwd: ctx.git.root });
    return ran.status === 0 ? ran.stdout.trim() : null;
  };
  const named = new Set<string>();
  for (const sha of ctx.git.lines(['rev-list', `${base}..${candidate}`])) {
    const message = ctx.git.out(['log', '-1', '--format=%B', sha]);
    for (const pattern of TRAILERS)
      for (const match of message.matchAll(pattern)) {
        const resolved = full(match[1]!);
        if (resolved) named.add(resolved);
      }
  }
  const same = new Set(
    ctx.git
      .lines(['cherry', candidate, release, base])
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2)),
  );
  const subjectOf = (sha: string): string => ctx.git.out(['log', '-1', '--format=%s', sha]);
  const ownTrailer = (sha: string): string | null => {
    const match = /\(cherry picked from commit ([0-9a-f]{7,40})\)/.exec(
      ctx.git.out(['log', '-1', '--format=%B', sha]),
    );
    return match ? full(match[1]!) : null;
  };
  const covered = (sha: string): boolean => {
    if (ctx.git.isAncestor(sha, candidate) || named.has(sha) || same.has(sha)) return true;
    const picked = ownTrailer(sha);
    return picked !== null && ctx.git.isAncestor(picked, candidate);
  };
  const missing: Missing[] = [];
  for (const sha of ctx.git.lines(['rev-list', '--first-parent', `${candidate}..${release}`])) {
    const subject = subjectOf(sha);
    if (isVersionCommit(subject)) continue;
    const parents = ctx.git.out(['log', '-1', '--format=%P', sha]).split(' ').filter(Boolean);
    if (parents.length > 1) {
      if (named.has(sha)) continue;
      const brought = ctx.git
        .lines(['rev-list', '--no-merges', `${parents[0]}..${parents[1]}`])
        .filter((each) => !isVersionCommit(subjectOf(each)));
      if (brought.every(covered)) continue;
    } else if (covered(sha)) {
      continue;
    }
    missing.push({ sha, subject, from: release });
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
          says: `${lost.sha.slice(0, 7)} "${lost.subject}" is in ${live.ref}, which ${environment} runs, and not in this release. Port it here, or mark it with a Marquee-Not-Needed: ${lost.sha.slice(0, 12)} trailer.`,
        });
      }
    }
  }
  return refusals;
}
