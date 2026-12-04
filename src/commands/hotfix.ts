import { type Context, onRecord } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import { commitsIn, missingFixes } from '../pieces/flowback.ts';
import { type Pick, type Picked, pickOnto } from '../pieces/picks.ts';
import { lineBranches, onMain, productionOf } from '../rings.ts';
import { lineFor, versionOfTag } from '../semver.ts';

export interface HotfixOptions {
  readonly prs: readonly number[];
  readonly commits: readonly string[];
}

const slug = (line: string): string => line.replaceAll('/', '-');

const parentsOf = (ctx: Context, sha: string): string[] =>
  ctx.git.out(['log', '-1', '--format=%P', sha]).split(' ').filter(Boolean);

function pick(ctx: Context, sha: string): Pick {
  return {
    source: sha,
    subject: ctx.git.out(['log', '-1', '--format=%s', sha]),
    merge: parentsOf(ctx, sha).length > 1,
  };
}

function rebasedPicks(ctx: Context, merge: string, subjects: readonly string[]): Pick[] | 'unclear' | null {
  if (subjects.length < 2 || parentsOf(ctx, merge).length > 1) return null;
  const shas = ctx.git.lines([
    'rev-list',
    '--reverse',
    '--first-parent',
    `--max-count=${subjects.length}`,
    merge,
  ]);
  const picks = shas.map((sha) => pick(ctx, sha));
  if (
    picks.length === subjects.length &&
    picks.every((each, at) => !each.merge && each.subject === subjects[at])
  )
    return picks;
  return picks.at(-1)?.subject === subjects.at(-1) ? 'unclear' : null;
}

function picksOf(
  ctx: Context,
  options: HotfixOptions,
): { picks: Pick[]; titles: string[]; refusals: Refusal[] } {
  const picks: Pick[] = [];
  const titles: string[] = [];
  const refusals: Refusal[] = [];
  for (const number of options.prs) {
    const pr = ctx.record.pullRequest(number);
    if (pr === null) {
      refusals.push({ gate: 'hotfix', says: `#${number} isn't a pull request ${ctx.record.where} knows.` });
      continue;
    }
    if (pr.mergeCommit === null || !ctx.git.exists(pr.mergeCommit)) {
      refusals.push({
        gate: 'hotfix',
        says: `#${number} isn't merged yet, or its merge isn't in this clone: fetch it first.`,
      });
      continue;
    }
    if (pr.base !== ctx.config.lines.main) {
      refusals.push({
        gate: 'hotfix',
        says: `#${number} merged into ${pr.base}; a hotfix picks from ${ctx.config.lines.main}.`,
      });
      continue;
    }
    const merge = ctx.git.out(['rev-parse', `${pr.mergeCommit}^{commit}`]);
    const rebased = rebasedPicks(ctx, merge, pr.commits ?? []);
    if (rebased === 'unclear') {
      refusals.push({
        gate: 'hotfix',
        says: `#${number} looks rebased onto ${ctx.config.lines.main}, but the ${pr.commits?.length ?? 0} commits ending at ${merge.slice(0, 12)} don't carry its commits' subjects: name them with --commit <sha>,<sha>…, oldest first.`,
      });
      continue;
    }
    if (rebased === null) picks.push({ ...pick(ctx, merge), subject: pr.title });
    else picks.push(...rebased);
    titles.push(`#${number} ${pr.title}`);
  }
  for (const commit of options.commits) {
    if (!ctx.git.exists(commit)) {
      refusals.push({ gate: 'hotfix', says: `${commit} isn't a commit in this clone.` });
      continue;
    }
    const sha = ctx.git.out(['rev-parse', `${commit}^{commit}`]);
    if (!onMain(ctx, sha)) {
      refusals.push({
        gate: 'hotfix',
        says: `${sha.slice(0, 12)} isn't on ${ctx.config.lines.main}; a hotfix picks from ${ctx.config.lines.main}.`,
      });
      continue;
    }
    const each = pick(ctx, sha);
    picks.push(each);
    titles.push(`${sha.slice(0, 7)} ${each.subject}`);
  }
  return { picks, titles, refusals };
}

const trailers = (picks: readonly Pick[]): string =>
  picks.map((each) => `- ${each.subject}\n  (cherry picked from commit ${each.source})`).join('\n');

interface Delivery {
  readonly steps: Step[];
  readonly refusals: Refusal[];
}

function deliver(
  ctx: Context,
  picked: Picked,
  head: string,
  base: string,
  title: string,
  body: string,
): Delivery {
  const remote = ctx.git.remoteBranches().includes(head)
    ? ctx.git.out(['rev-parse', `refs/remotes/origin/${head}`])
    : null;
  const theirs =
    remote === null
      ? []
      : commitsIn(ctx, [`${picked.base}..${remote}`]).filter(
          (commit) => !commit.body.includes('(cherry picked from commit '),
        );
  if (theirs.length > 0) {
    return {
      steps: [],
      refusals: [
        {
          gate: 'hotfix',
          says: `${head} holds ${theirs.map((each) => `${each.sha.slice(0, 7)} "${each.subject}"`).join(', ')}, which no run of marquee hotfix made, so it isn't replaced: merge or close its pull request, or delete the branch, then run again.`,
        },
      ],
    };
  }
  const same =
    remote !== null &&
    ctx.git.out(['rev-parse', `${remote}^{tree}`]) === ctx.git.out(['rev-parse', `${picked.tip}^{tree}`]);
  const steps: Step[] = [];
  if (!same) {
    const push = [
      'git',
      'push',
      ...(remote === null ? [] : [`--force-with-lease=refs/heads/${head}:${remote}`]),
      'origin',
      `${picked.tip}:refs/heads/${head}`,
    ];
    steps.push({
      piece: 'hotfix',
      does: `Push the picks as ${head}${remote === null ? '' : ', replacing what an earlier run pushed there'}`,
      run: push,
      act: () => (ctx.git.out(push.slice(1)), undefined),
    });
  }
  const open = ctx.record.pullRequestFrom(head, base);
  if (open !== null) {
    steps.push({
      piece: 'hotfix',
      does: `Keep #${open.number}, already open from ${head} into ${base}, with its title and description brought up to date`,
      call: onRecord(
        ctx,
        `gh pr edit ${open.number} --title "${title}" --body <the picks>`,
        `#${open.number}'s title`,
      ),
      act: () => {
        ctx.record.editPullRequest(open.number, { title, body });
        return `#${open.number}`;
      },
    });
    return { steps, refusals: [] };
  }
  steps.push({
    piece: 'hotfix',
    does: `Open the pull request into ${base}`,
    call: onRecord(
      ctx,
      `gh pr create --base ${base} --head ${head} --title "${title}"`,
      `a pull request from ${head} into ${base}`,
    ),
    act: () => `#${ctx.record.openPullRequest({ base, head, title, body })}`,
  });
  return { steps, refusals: [] };
}

function handPort(
  first: readonly string[],
  head: string,
  from: string,
  into: string,
  picks: readonly Pick[],
  picked: Picked,
): string {
  const named = picked.conflicts
    .map((each) => `${each.source.slice(0, 7)} (${each.files.join(', ') || 'git names no file'})`)
    .join(', ');
  const already = new Set(picked.already.map((each) => each.source));
  return [
    `${named} ${picked.conflicts.length === 1 ? "doesn't" : "don't"} apply cleanly on ${into}. Port the picks by hand, in order:`,
    ...first,
    `git fetch origin && git switch -c ${head} ${from}`,
    ...picks
      .filter((each) => !already.has(each.source))
      .map((each) => `git cherry-pick -x${each.merge ? ' -m 1' : ''} ${each.source}`),
    'When a pick stops: resolve, git add, then git cherry-pick --continue.',
    `git push -u origin ${head}, then open a pull request into ${into}.`,
  ].join('\n');
}

export function hotfixPlan(ctx: Context, options: HotfixOptions): Plan {
  const template = ctx.config.lines.release;
  if (template === null) {
    throw new MarqueeError(
      'config',
      'marquee.yaml names no release line (`lines.release`), so there is no line to cut.',
    );
  }
  if (options.prs.length === 0 && options.commits.length === 0) {
    throw new MarqueeError('usage', 'marquee hotfix needs --pr <n>[,<n>…] or --commit <sha>[,<sha>…].');
  }
  const production = productionOf(ctx);
  if (production.tag === null)
    throw new MarqueeError('refused', 'Production runs nothing yet, so there is no tag to cut a line from.');
  const version = versionOfTag(ctx.config.tag, production.tag);
  if (!version || !ctx.git.exists(production.tag)) {
    throw new MarqueeError(
      'record',
      `Production runs ${production.tag}, which this clone has no tag for: fetch the tags first.`,
    );
  }
  const line = lineFor(template, version);
  const branch = lineBranches(ctx).find((each) => each.name === line) ?? null;
  const says = [
    `Marquee reads ${ctx.record.where}.`,
    `Production runs ${production.tag}${production.deployment ? ` (Deployment ${production.deployment})` : ''}, so the line is ${line}.`,
  ];
  const { picks, titles, refusals } = picksOf(ctx, options);
  if (titles.length > 0) says.push(`The fix: ${titles.join('; ')}.`);
  if (ctx.config.lines.fixLands === 'line') {
    refusals.push({
      gate: 'hotfix',
      says: `This project lands fixes on the line first (lines.fix-lands: line): merge the fix into ${line}, and marquee hotfix --forward brings it to ${ctx.config.lines.main}.`,
    });
  }
  const head = `marquee/hotfix/${slug(line)}-${options.prs.join('-') || picks.map((each) => each.source.slice(0, 7)).join('-')}`;
  const facts = { line, production: production.tag, release: production.tag, head };
  const steps: Step[] = [];
  let onto = production.tag;
  let first: string[] = [];
  if (branch === null) {
    const cut = ['git', 'push', 'origin', `${production.tag}^{commit}:refs/heads/${line}`];
    first = [cut.join(' ')];
    steps.push({
      piece: 'hotfix',
      does: `Cut ${line} from ${production.tag}`,
      run: cut,
      act: () => (ctx.git.out(cut.slice(1)), undefined),
    });
  } else if (ctx.git.isAncestor(production.tag, branch.ref)) {
    onto = branch.ref;
    says.push(`${line} already holds ${production.tag}; the fix goes on top of it.`);
  } else {
    const lost = missingFixes(ctx, production.tag, branch.ref);
    if (lost.length > 0) {
      refusals.push({
        gate: 'hotfix',
        says: `${line} doesn't hold ${production.tag}, and it has fixes ${production.tag} lacks (${lost.map((each) => each.sha.slice(0, 7)).join(', ')}), so it can't be moved there.`,
      });
    } else {
      const old = ctx.git.out(['rev-parse', branch.ref]);
      const repoint = [
        'git',
        'push',
        `--force-with-lease=refs/heads/${line}:${old}`,
        'origin',
        `${production.tag}^{commit}:refs/heads/${line}`,
      ];
      first = [repoint.join(' ')];
      steps.push({
        piece: 'hotfix',
        does: `Move ${line} to ${production.tag}: it was cut from an older tag, and every fix on it is in ${production.tag}`,
        run: repoint,
        act: () => (ctx.git.out(repoint.slice(1)), undefined),
      });
    }
  }
  if (refusals.length > 0) return { command: 'hotfix', says, facts, refusals, steps: [] };
  const picked = pickOnto(ctx, onto, picks);
  if (picked.conflicts.length > 0) {
    const port = handPort(first, head, `origin/${line}`, line, picks, picked);
    return { command: 'hotfix', says, facts, refusals: [{ gate: 'hotfix', says: port }], steps: [] };
  }
  if (picked.applied.length === 0) {
    return {
      command: 'hotfix',
      says: [...says, `${line} already holds every fix asked for: there is nothing to pick.`],
      facts,
      refusals: [],
      steps: [],
    };
  }
  steps.push({
    piece: 'hotfix',
    does: `Cherry-pick ${picked.applied.length === 1 ? 'the fix' : `the ${picked.applied.length} fixes, in order,`} onto ${line}, each with -x`,
    call: `git merge-tree --write-tree, then git commit-tree with "(cherry picked from commit …)": what git cherry-pick -x${picked.applied.some((each) => each.merge) ? ' -m 1' : ''} makes, without a working tree`,
    note: `${picked.applied.map((each) => `${each.source.slice(0, 7)} ${each.subject}`).join('; ')}: ${picked.applied.length === 1 ? 'it applies' : 'they apply'} cleanly, as ${picked.tip.slice(0, 12)}.${picked.already.length > 0 ? ` ${picked.already.length} more ${picked.already.length === 1 ? 'is' : 'are'} already on ${line}.` : ''}`,
    act: () => picked.tip.slice(0, 12),
  });
  const title = `Hotfix: ${titles.join('; ')}, to ${line}`;
  const body = `Cherry-picked from ${ctx.config.lines.main} onto ${line}, cut from ${production.tag}, which production runs.\n\n${trailers(picked.applied)}`;
  const delivery = deliver(ctx, picked, head, line, title, body);
  if (delivery.refusals.length > 0)
    return { command: 'hotfix', says, facts, refusals: delivery.refusals, steps: [] };
  return { command: 'hotfix', says, facts, refusals, steps: [...steps, ...delivery.steps] };
}

export function forwardPlan(ctx: Context): Plan {
  const line = ctx.git.currentBranch() ?? ctx.env.GITHUB_REF_NAME ?? '';
  const branch = lineBranches(ctx).find((each) => each.name === line);
  if (!branch)
    throw new MarqueeError(
      'usage',
      `marquee hotfix --forward runs on a release line; ${line || 'this checkout'} isn't one.`,
    );
  const main = ctx.git.mainRef(ctx.config.lines.main);
  if (main === null)
    throw new MarqueeError('record', `There is no ${ctx.config.lines.main} in this clone: fetch it first.`);
  const into = ctx.config.lines.main;
  const says = [`Marquee reads ${ctx.record.where}.`, `${line}'s fixes that ${into} lacks go forward to it.`];
  const missing = missingFixes(ctx, main, branch.ref).toReversed();
  const head = `marquee/forward/${slug(line)}`;
  const facts = { line, release: line, head };
  if (missing.length === 0) {
    return {
      command: 'hotfix',
      says: [...says, `${into} already holds every fix on ${line}.`],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const picks = missing.map((each) => pick(ctx, each.sha));
  const picked = pickOnto(ctx, main, picks);
  const refusals: Refusal[] =
    picked.conflicts.length > 0
      ? [{ gate: 'hotfix', says: handPort([], head, `origin/${into}`, into, picks, picked) }]
      : [];
  if (refusals.length > 0 || picked.applied.length === 0) {
    return {
      command: 'hotfix',
      says: refusals.length > 0 ? says : [...says, `${into} already holds every fix on ${line}.`],
      facts,
      refusals,
      steps: [],
    };
  }
  const steps: Step[] = [
    {
      piece: 'hotfix',
      does: `Cherry-pick ${picked.applied.length === 1 ? 'the fix' : `the ${picked.applied.length} fixes, in order,`} onto ${into}, each with -x`,
      call: 'git merge-tree --write-tree, then git commit-tree with "(cherry picked from commit …)", as git cherry-pick -x does',
      note: picked.applied.map((each) => `${each.source.slice(0, 7)} ${each.subject}`).join('; '),
      act: () => picked.tip.slice(0, 12),
    },
  ];
  const title = `Forward-port ${line} to ${into}`;
  const body = `${line} holds fixes ${into} lacks; this brings them forward, each with its -x trailer.\n\n${trailers(picked.applied)}`;
  const delivery = deliver(ctx, picked, head, into, title, body);
  if (delivery.refusals.length > 0)
    return { command: 'hotfix', says, facts, refusals: delivery.refusals, steps: [] };
  return { command: 'hotfix', says, facts, refusals, steps: [...steps, ...delivery.steps] };
}
