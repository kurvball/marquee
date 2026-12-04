import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Context, packageName, versionNow, runCommand, withheld } from '../context.ts';
import type { Plan, Step } from '../plan.ts';
import { execArgs, managerOf } from '../pm.ts';
import { tidyChangelog } from '../pieces/changelog.ts';
import { collisionOf, nextVersion, raisable, raiseToMinor, waitingChangesets } from '../pieces/changesets.ts';
import { stampAll, unreleasedIn } from '../pieces/stamp.ts';
import { openLines } from '../rings.ts';
import { bumped, formatVersion, versionOfTag } from '../semver.ts';

export function branchOf(ctx: Context): string {
  return ctx.env.GITHUB_REF_NAME || ctx.git.currentBranch() || ctx.config.lines.main;
}

export function versionPlan(ctx: Context): Plan {
  const name = packageName(ctx);
  const current = versionNow(ctx.config);
  const waiting = waitingChangesets(ctx.config.root);
  const next = nextVersion(current, waiting, name);
  const branch = branchOf(ctx);
  const onMain = branch === ctx.config.lines.main;
  const says = [`${name} is at ${formatVersion(current)} on ${branch}.`];
  const facts = { version: formatVersion(current), line: branch };
  if (next === null) {
    return {
      command: 'version',
      says: [...says, `No changeset for ${name} waits, so there is nothing to version.`],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const steps: Step[] = [];
  let after = next;
  const lines = onMain
    ? openLines(ctx).map((line) => ({
        name: line.name,
        latest: line.latest === null ? null : versionOfTag(ctx.config.tag, line.latest),
      }))
    : [];
  const collision = collisionOf(next, lines);
  const raise = collision ? raisable(waiting, name) : null;
  if (collision && raise) {
    after = bumped(current, 'minor');
    steps.push({
      piece: 'versioning',
      does: `Raise ${raise.file} to minor, so main moves to ${formatVersion(after)} and stays above ${collision.line}`,
      call: `${raise.file}: '${name}': patch → minor`,
      note: `${collision.line} takes ${collision.latest.major}.${collision.latest.minor}.x patches; main's next version would have been ${formatVersion(next)}.`,
      act: () => {
        raiseToMinor(ctx.config.root, raise.file, name);
        return `${raise.file} now says minor.`;
      },
    });
  }
  says.push(`The changesets waiting make it ${formatVersion(after)}.`);
  const manager = managerOf(ctx.config);
  const changeset = execArgs(manager, 'changeset', ['version']);
  steps.push({
    piece: 'versioning',
    does: "Run Changesets' version step: the version in package.json, and a changelog section from the changesets",
    run: changeset,
    act: () => {
      const ran = ctx.run(changeset[0]!, changeset.slice(1), { cwd: ctx.config.root, env: withheld() });
      if (ran.status !== 0)
        throw new Error(`${changeset.join(' ')} failed: ${`${ran.stderr}${ran.stdout}`.trim()}`);
      return `${name} is now ${formatVersion(versionNow(ctx.config))}.`;
    },
  });
  const changelog = join(ctx.config.root, ctx.config.changelog.file);
  const today = ctx.now().toISOString().slice(0, 10);
  steps.push({
    piece: 'versioning',
    does: `Place the new section under the changelog's introduction, and date it ${today}`,
    call: `${ctx.config.changelog.file}: the new section below the introduction, with "_Released ${today}._"`,
    act: () => {
      if (!existsSync(changelog)) return `There is no ${ctx.config.changelog.file} to tidy.`;
      const version = formatVersion(versionNow(ctx.config));
      const text = readFileSync(changelog, 'utf8');
      if (!text.split('\n').includes(`## ${version}`))
        return `${ctx.config.changelog.file} has no section for ${version} to date.`;
      const tidied = tidyChangelog(text, today, version);
      writeFileSync(changelog, tidied.text);
      return tidied.moved.length > 0 ? `Dated ${tidied.moved.join(', ')}.` : 'Nothing new to place.';
    },
  });
  const stamped = unreleasedIn(ctx.config.root, ctx.config.docs.since);
  if (stamped.length > 0) {
    steps.push({
      piece: 'versioning',
      does: `Replace "unreleased" with ${formatVersion(after)} in ${stamped.length} ${stamped.length === 1 ? 'file' : 'files'}`,
      call: stamped.map((each) => each.file.slice(ctx.config.root.length + 1)).join(', '),
      act: () => {
        const version = formatVersion(versionNow(ctx.config));
        return `Stamped ${version} in ${stampAll(stamped, version).length} files.`;
      },
    });
  }
  const format = ctx.config.changelog.format;
  if (format !== null) {
    steps.push({
      piece: 'versioning',
      does: 'Format what the version step wrote',
      shell: format,
      act: () => {
        const ran = runCommand(ctx, format);
        if (ran.status !== 0) throw new Error(`${format} failed: ${`${ran.stderr}${ran.stdout}`.trim()}`);
        return undefined;
      },
    });
  }
  return {
    command: 'version',
    says,
    facts: { ...facts, next: formatVersion(after), ...(collision && raise ? { raised: raise.file } : {}) },
    refusals: [],
    steps,
  };
}
