import type { Context } from '../context.ts';
import { onRecord } from '../context.ts';
import { MarqueeError } from '../errors.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import { missingFixes } from '../pieces/flowback.ts';
import { type Pick, pickOnto } from '../pieces/picks.ts';
import { lineBranches, productionOf } from '../rings.ts';
import { lineFor, versionOfTag } from '../semver.ts';

export interface HotfixOptions {
  readonly prs: readonly number[];
  readonly commits: readonly string[];
}

const slug = (line: string): string => line.replaceAll('/', '-');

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
    picks.push({ source: pr.mergeCommit, subject: pr.title, merge: true });
    titles.push(`#${number} ${pr.title}`);
  }
  for (const commit of options.commits) {
    if (!ctx.git.exists(commit)) {
      refusals.push({ gate: 'hotfix', says: `${commit} isn't a commit in this clone.` });
      continue;
    }
    const sha = ctx.git.out(['rev-parse', `${commit}^{commit}`]);
    const subject = ctx.git.out(['log', '-1', '--format=%s', sha]);
    const merge = ctx.git.out(['log', '-1', '--format=%P', sha]).split(' ').length > 1;
    picks.push({ source: sha, subject, merge });
    titles.push(`${sha.slice(0, 7)} ${subject}`);
  }
  return { picks, titles, refusals };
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
  says.push(`The fix: ${titles.join('; ')}.`);
  const steps: Step[] = [];
  let onto = production.tag;
  if (branch === null) {
    const cut = ['git', 'push', 'origin', `${production.tag}^{commit}:refs/heads/${line}`];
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
      steps.push({
        piece: 'hotfix',
        does: `Move ${line} to ${production.tag}: it was cut from an older tag, and every fix on it is in ${production.tag}`,
        run: repoint,
        act: () => (ctx.git.out(repoint.slice(1)), undefined),
      });
    }
  }
  const picked = refusals.length === 0 ? pickOnto(ctx, onto, picks) : null;
  if (picked && picked.conflicts.length > 0) {
    const head = `marquee/hotfix/${slug(line)}`;
    for (const conflict of picked.conflicts) {
      refusals.push({
        gate: 'hotfix',
        says: [
          `${conflict.source.slice(0, 7)} doesn't apply cleanly on ${line}: ${conflict.files.join(', ')}. Port it by hand:`,
          `git fetch origin && git switch -c ${head} ${branch ? `origin/${line}` : production.tag}`,
          `git cherry-pick -x${picks.find((each) => each.source === conflict.source)?.merge ? ' -m 1' : ''} ${conflict.source}  (resolve, git add, git cherry-pick --continue)`,
          `git push -u origin ${head}, then open a pull request into ${line}.`,
        ].join('\n'),
      });
    }
  }
  const head = `marquee/hotfix/${slug(line)}-${options.prs.join('-') || picks.map((each) => each.source.slice(0, 7)).join('-')}`;
  if (picked && picked.conflicts.length === 0) {
    steps.push({
      piece: 'hotfix',
      does: `Cherry-pick ${picks.length === 1 ? 'the fix' : `the ${picks.length} fixes, in order,`} onto ${line}, each with -x`,
      call: `git merge-tree --write-tree, then git commit-tree with "(cherry picked from commit …)": what git cherry-pick -x${picks.some((each) => each.merge) ? ' -m 1' : ''} makes, without a working tree`,
      note: `${picks.map((each) => `${each.source.slice(0, 7)} ${each.subject}`).join('; ')}: ${picks.length === 1 ? 'it applies' : 'they apply'} cleanly, as ${picked.tip.slice(0, 12)}.`,
      act: () => picked.tip.slice(0, 12),
    });
    const push = ['git', 'push', 'origin', `${picked.tip}:refs/heads/${head}`];
    steps.push({
      piece: 'hotfix',
      does: `Push the picks as ${head}`,
      run: push,
      act: () => (ctx.git.out(push.slice(1)), undefined),
    });
    const title = `Hotfix: ${titles.join('; ')}, to ${line}`;
    steps.push({
      piece: 'hotfix',
      does: `Open the pull request into ${line}`,
      call: onRecord(
        ctx,
        `gh pr create --base ${line} --head ${head} --title "${title}"`,
        `a pull request from ${head} into ${line}`,
      ),
      act: () => {
        const number = ctx.record.openPullRequest({
          base: line,
          head,
          title,
          body: `Cherry-picked from ${ctx.config.lines.main} onto ${line}, cut from ${production.tag}, which production runs.\n\n${titles.map((each) => `- ${each}`).join('\n')}`,
        });
        return `#${number}`;
      },
    });
  }
  return {
    command: 'hotfix',
    says,
    facts: { line, production: production.tag, release: production.tag, head },
    refusals,
    steps,
  };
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
  const says = [
    `Marquee reads ${ctx.record.where}.`,
    `${line}'s fixes that ${ctx.config.lines.main} lacks go forward to it.`,
  ];
  const missing = missingFixes(ctx, main, branch.ref).toReversed();
  const head = `marquee/forward/${slug(line)}-${(missing[0]?.sha ?? '').slice(0, 7)}`;
  const facts = { line, release: line, head };
  if (missing.length === 0) {
    return {
      command: 'hotfix',
      says: [...says, `${ctx.config.lines.main} already holds every fix on ${line}.`],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const picks = missing.map((each) => ({
    source: each.sha,
    subject: each.subject,
    merge: ctx.git.out(['log', '-1', '--format=%P', each.sha]).split(' ').length > 1,
  }));
  const picked = pickOnto(ctx, main, picks);
  const refusals: Refusal[] = picked.conflicts.map((conflict) => ({
    gate: 'hotfix',
    says: [
      `${conflict.source.slice(0, 7)} doesn't apply cleanly on ${ctx.config.lines.main}: ${conflict.files.join(', ')}. Port it by hand:`,
      `git fetch origin && git switch -c marquee/forward/${slug(line)} origin/${ctx.config.lines.main}`,
      `git cherry-pick -x${picks.find((each) => each.source === conflict.source)?.merge ? ' -m 1' : ''} ${conflict.source}  (resolve, git add, git cherry-pick --continue)`,
      `git push -u origin marquee/forward/${slug(line)}, then open a pull request into ${ctx.config.lines.main}.`,
    ].join('\n'),
  }));
  const steps: Step[] = [
    {
      piece: 'hotfix',
      does: `Cherry-pick ${picks.length === 1 ? 'the fix' : `the ${picks.length} fixes, in order,`} onto ${ctx.config.lines.main}, each with -x`,
      call: 'git merge-tree --write-tree, then git commit-tree with "(cherry picked from commit …)", as git cherry-pick -x does',
      note: picks.map((each) => `${each.source.slice(0, 7)} ${each.subject}`).join('; '),
      act: () => picked.tip.slice(0, 12),
    },
  ];
  const push = ['git', 'push', 'origin', `${picked.tip}:refs/heads/${head}`];
  steps.push({
    piece: 'hotfix',
    does: `Push the picks as ${head}`,
    run: push,
    act: () => (ctx.git.out(push.slice(1)), undefined),
  });
  const title = `Forward-port ${line} to ${ctx.config.lines.main}`;
  steps.push({
    piece: 'hotfix',
    does: `Open the pull request into ${ctx.config.lines.main}`,
    call: onRecord(
      ctx,
      `gh pr create --base ${ctx.config.lines.main} --head ${head} --title "${title}"`,
      `a pull request from ${head} into ${ctx.config.lines.main}`,
    ),
    act: () =>
      `#${ctx.record.openPullRequest({
        base: ctx.config.lines.main,
        head,
        title,
        body: `${line} holds fixes ${ctx.config.lines.main} lacks; this brings them forward, each with its -x trailer.\n\n${picks.map((each) => `- ${each.source.slice(0, 7)} ${each.subject}`).join('\n')}`,
      })}`,
  });
  return { command: 'hotfix', says, facts, refusals, steps };
}
