import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Moment } from '../config/types.ts';
import { type Context, distTagFor, onRecord, packageName, versionNow } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import { changelogSection } from '../pieces/changelog.ts';
import { changedDependencies, familyOf, lineRefusals } from '../pieces/family.ts';
import { builtHere, custodyRefusals, partsRefusals } from '../pieces/desktop.ts';
import { commitsIn, flowBackRefusals, notNeeded } from '../pieces/flowback.ts';
import { migrationsOf } from '../pieces/migrations.ts';
import { gatesAt, runGate } from '../pieces/gates.ts';
import { type Dependency, manifestSha, writeManifest } from '../pieces/manifest.ts';
import { runTold, type Told, toldSummary } from '../pieces/told.ts';
import { artifactOf, filesIn, unitSteps, type Work, workFolder } from '../pieces/units.ts';
import { environmentOf, lastRing, lineOf, productionOf, versionTags } from '../rings.ts';
import { compareVersions, formatVersion, parseVersion, tagFor } from '../semver.ts';
import { tarballOf } from './plan.ts';

export type TagState = 'none' | 'here' | 'elsewhere';

export function tagState(ctx: Context, tag: string): TagState {
  if (!ctx.git.exists(tag)) return 'none';
  return ctx.git.isAncestor(tag, 'HEAD') ? 'here' : 'elsewhere';
}

const hasOrigin = (ctx: Context): boolean => ctx.git.ok(['remote', 'get-url', 'origin']);

const TRUSTED_NPM = '11.5.1';

function npmAuthOf(ctx: Context): { says: string } | { refusal: Refusal } {
  if (ctx.env.NODE_AUTH_TOKEN)
    return {
      says: 'With the token in NODE_AUTH_TOKEN. Trusted publishing needs no stored token: see the npm guide.',
    };
  if (!ctx.env.ACTIONS_ID_TOKEN_REQUEST_URL) {
    return {
      refusal: {
        gate: 'npm',
        says: "NPM_PUBLISH is on, and this job has neither npm's trusted publishing (the workflow's `id-token: write`) nor a token in NODE_AUTH_TOKEN.",
      },
    };
  }
  const said = ctx.run('npm', ['--version']).stdout.trim();
  const version = parseVersion(said);
  const recent = version !== null && compareVersions(version, parseVersion(TRUSTED_NPM)!) >= 0;
  return recent
    ? {
        says: "Through npm's trusted publishing, with this workflow's own identity and no stored token. npm adds provenance when the repository is public.",
      }
    : {
        refusal: {
          gate: 'npm',
          says: `npm's trusted publishing needs npm ${TRUSTED_NPM} or later, and this job has ${said || 'no npm'}: install a newer one before the release.`,
        },
      };
}

function isPrivate(ctx: Context): boolean {
  const parsed = parseJson(
    existsSync(join(ctx.config.root, 'package.json'))
      ? readFileSync(join(ctx.config.root, 'package.json'), 'utf8')
      : '',
  );
  return parsed.ok && isObject(parsed.value) && parsed.value.private === true;
}

function previousOn(ctx: Context, tag: string): string | null {
  const current = versionNow(ctx.config);
  return (
    versionTags(ctx, 'HEAD').find((each) => each.tag !== tag && compareVersions(each.version, current) < 0)
      ?.tag ?? null
  );
}

interface Before {
  readonly kept: ReadonlyMap<string, string>;
  readonly built: ReadonlySet<string>;
  readonly dependencies: readonly Dependency[] | null;
  readonly migrations: readonly { name: string }[] | null;
}

function beforeOf(ctx: Context, previous: string | null): Before {
  const text = previous === null ? null : ctx.record.asset(previous, 'manifest.json');
  const parsed = text === null ? null : parseJson(text);
  if (!parsed?.ok || !isObject(parsed.value))
    return { kept: new Map(), built: new Set(), dependencies: null, migrations: null };
  const value = parsed.value as {
    kept?: { unit: string; from: string }[];
    built?: { unit: string }[];
    dependencies?: Dependency[];
    migrations?: { name: string }[];
  };
  return {
    kept: new Map((value.kept ?? []).map((each) => [each.unit, each.from])),
    built: new Set((value.built ?? []).map((each) => each.unit)),
    dependencies: value.dependencies ?? [],
    migrations: value.migrations ?? [],
  };
}

function notBroughtOver(ctx: Context, previous: string | null): string[] {
  return notNeeded(commitsIn(ctx, [previous ? `${previous}..HEAD` : 'HEAD'])).map((each) => {
    const ran = ctx.run('git', ['log', '-1', '--format=%s', `${each.sha}^{commit}`], { cwd: ctx.git.root });
    const subject = ran.status === 0 ? ` "${ran.stdout.trim()}"` : '';
    return `- ${each.sha.slice(0, 12)}${subject}: ${each.why || 'no reason given'}`;
  });
}

function notesOf(section: string, dependencies: string[], skipped: string[], told: Told | null): string {
  const parts = [section];
  if (dependencies.length > 0) parts.push(['### Family dependencies', '', ...dependencies].join('\n'));
  if (skipped.length > 0) parts.push(['### Not brought over', '', ...skipped].join('\n'));
  const summary = toldSummary(told);
  if (summary.length > 0) parts.push(summary.join('\n'));
  return parts.join('\n\n');
}

export function releasePlan(ctx: Context, acting = false): Plan {
  const name = packageName(ctx);
  const version = formatVersion(versionNow(ctx.config));
  const tag = tagFor(ctx.config.tag, version);
  if (hasOrigin(ctx)) ctx.git.ok(['fetch', '--quiet', 'origin', `refs/tags/${tag}:refs/tags/${tag}`]);
  const state = tagState(ctx, tag);
  const line = lineOf(ctx, tag);
  const main = line === ctx.config.lines.main;
  const previous = previousOn(ctx, tag);
  const environment = environmentOf(ctx.config, lastRing(ctx.config), line);
  const found = ctx.record.release(tag);
  const leftover = found !== null && found.draft && ctx.config.implicitRing;
  const released = leftover ? null : found;
  const recorded =
    !ctx.config.implicitRing ||
    ctx.record.deployments(environment).some((each) => each.ref === tag && each.state === 'success');
  const npm = ctx.config.units.find((unit) => unit.kind === 'npm');
  const npmOn = ctx.env.NPM_PUBLISH === 'true' && npm !== undefined && ctx.config.implicitRing;
  const tagged = state === 'none' ? null : ctx.git.out(['rev-parse', `${tag}^{commit}`]);
  const published =
    !npmOn || ctx.run('npm', ['view', `${name}@${version}`, 'version']).stdout.trim() === version;
  const says = [
    `Marquee reads ${ctx.record.where}.`,
    `The release: ${tag}, from ${line}${previous ? `; the release before it on this line is ${previous}` : ''}.`,
  ];
  const facts = { version, release: tag, line, state, previous };
  const refusals: Refusal[] = [];
  if (leftover) {
    refusals.push({
      gate: 'release',
      says: `A draft Release ${tag} is left over from a run that stopped before publishing it: delete it (gh release delete ${tag}) and run again.`,
    });
  }
  if (state === 'elsewhere') {
    refusals.push({
      gate: 'release',
      says: `${tag} already exists on another line, so ${line} can't release ${version}: give it the next version with a changeset.`,
    });
  }
  const changelog = join(ctx.config.root, ctx.config.changelog.file);
  const section = existsSync(changelog) ? changelogSection(readFileSync(changelog, 'utf8'), version) : null;
  if (!released && !section)
    refusals.push({
      gate: 'release',
      says: `${ctx.config.changelog.file} has no section for ${version}: run the version step first.`,
    });
  if (!released && state === 'here' && tagged !== ctx.git.out(['rev-parse', 'HEAD'])) {
    refusals.push({
      gate: 'release',
      says: `${tag} names ${(tagged ?? '').slice(0, 12)}, and this checkout is at another commit: check out ${tag} to finish its release, so what is built is what the tag names.`,
    });
  }
  if (!released && ctx.git.lines(['status', '--porcelain', '--untracked-files=no']).length > 0) {
    refusals.push({
      gate: 'release',
      says: 'The checkout has uncommitted changes, which a build would carry: commit or stash them first.',
    });
  }
  const npmAuth = npmOn ? npmAuthOf(ctx) : null;
  if (npmAuth !== null && 'refusal' in npmAuth) refusals.push(npmAuth.refusal);
  if (npmOn && isPrivate(ctx)) {
    refusals.push({
      gate: 'npm',
      says: 'NPM_PUBLISH is on, but package.json says "private": true: take it out to publish.',
    });
  }
  const before = beforeOf(ctx, previous);
  const family = familyOf(ctx);
  refusals.push(...family.refusals);
  if (!released) refusals.push(...flowBackRefusals(ctx, 'HEAD', line));
  for (const unit of released ? [] : ctx.config.units) {
    if (unit.kind === 'electron' || unit.kind === 'tauri')
      refusals.push(...partsRefusals(ctx, unit), ...custodyRefusals(ctx, unit, builtHere(ctx, unit), acting));
  }
  for (const unit of ctx.config.units) {
    if (unit.kind !== 'migrations' || released) continue;
    const baseline =
      before.migrations !== null && before.migrations.length > 0
        ? before.migrations
        : beforeOf(ctx, productionOf(ctx).tag).migrations;
    if (baseline === null || baseline.length === 0) continue;
    const had = new Set(baseline.map((each) => each.name));
    for (const migration of migrationsOf(ctx, unit).filter(
      (each) => !had.has(each.name) && each.kind === 'unknown',
    )) {
      refusals.push({
        gate: 'migrations',
        says: `${migration.name} is new, isn't declared expand or contract, and ${migration.why}: declare its kind in marquee.yaml or a "-- marquee:" header.`,
      });
    }
  }
  if (!main) refusals.push(...lineRefusals(family.dependencies, before.dependencies ?? [], line));
  if (state === 'here' && released && recorded && published) {
    return {
      command: 'release',
      says: [...says, `${tag} is already released: there is nothing to do.`],
      facts,
      refusals: [],
      steps: [],
    };
  }
  const work: Work = { out: workFolder(ctx, tag), tag, built: [], kept: [], gates: [], migrations: [] };
  const steps: Step[] = [];
  let told: Told | null = null;
  let files: string[] = [];
  let notes = '';
  if (!released) {
    const moment: Moment = main ? 'release' : 'hotfix';
    const values = { base: previous ?? '', head: 'HEAD', tag, version, line, production: previous ?? '' };
    for (const gate of gatesAt(ctx, moment)) {
      steps.push({
        piece: 'gate',
        does: `Run the gate ${gate.name}`,
        shell: gate.run,
        act: () => {
          const verdict = runGate(ctx, gate, values);
          mkdirSync(work.out, { recursive: true });
          const asset = `gate-${gate.name}.json`;
          writeFileSync(join(work.out, asset), `${JSON.stringify(verdict.json ?? null, null, 2)}\n`);
          work.gates.push({ gate: gate.name, ok: verdict.ok, asset });
          if (!verdict.ok) throw new Error(`the gate ${gate.name} refused: ${verdict.says}`);
          return verdict.says;
        },
      });
    }
    for (const unit of ctx.config.units)
      steps.push(
        ...unitSteps(
          ctx,
          unit,
          work,
          previous,
          before.kept.get(unit.name) ?? (before.built.has(unit.name) ? previous : null),
        ),
      );
    const toldCommand = ctx.config.told;
    if (toldCommand !== null) {
      steps.push({
        piece: 'notes',
        does: `Record what agents are told at ${tag}${previous ? `, and compare it with ${previous}'s told.json` : ''}`,
        shell: toldCommand,
        act: () => {
          mkdirSync(work.out, { recursive: true });
          told = runTold(ctx, toldCommand, work.out, previous);
          return toldSummary(told).at(-1);
        },
      });
    }
    steps.push({
      piece: 'record',
      does: 'Write manifest.json, SHA256SUMS and the release notes',
      call: `${work.out.slice(ctx.config.root.length + 1)}/: manifest.json, SHA256SUMS, notes.md`,
      act: () => {
        mkdirSync(work.out, { recursive: true });
        const extra = filesIn(work.out).filter((file) => /\/(gate-.*|told(-diff)?)\.json$/.test(file));
        files = writeManifest(
          ctx,
          work,
          { project: name, version, line, dependencies: family.dependencies },
          extra,
        );
        notes = notesOf(
          section ?? '',
          before.dependencies === null ? [] : changedDependencies(family.dependencies, before.dependencies),
          notBroughtOver(ctx, previous),
          told,
        );
        writeFileSync(join(work.out, 'notes.md'), `${notes}\n`);
        return `${files.length} files, ${work.built.length} built and ${work.kept.length} kept units.`;
      },
    });
  }
  if (state === 'none') {
    const tagArgs = ['git', 'tag', '-a', tag, '-m', `${name} ${version}`];
    steps.push({
      piece: 'record',
      does: `Tag ${tag}`,
      run: tagArgs,
      act: () => {
        ctx.git.out(tagArgs.slice(1));
        return ctx.git.out(['rev-parse', `${tag}^{commit}`]).slice(0, 12);
      },
    });
    const push = ['git', 'push', 'origin', `refs/tags/${tag}`];
    steps.push({
      piece: 'record',
      does: `Push ${tag}`,
      run: push,
      ...(hasOrigin(ctx) ? {} : { skip: 'this clone has no origin' }),
      act: () => {
        ctx.git.out(push.slice(1));
        return undefined;
      },
    });
  }
  if (!released) {
    const draft = !ctx.config.implicitRing;
    steps.push({
      piece: 'record',
      does: `Create the GitHub Release ${tag}${draft ? ' as a draft, until its last ring publishes it' : main ? ', marked latest' : ', not marked latest'}`,
      call: onRecord(
        ctx,
        `gh release create ${tag} <the files above> --title ${tag} --notes-file notes.md --verify-tag --latest=${main && !draft}${draft ? ' --draft' : ''}`,
        `a Release ${tag} with the files above${draft ? ', as a draft' : ''}`,
      ),
      act: () => {
        ctx.record.createRelease({ tag, notes, files, latest: main && !draft, draft });
        return `${files.length} files attached.`;
      },
    });
  }
  if (npm !== undefined && npm.kind === 'npm' && ctx.config.implicitRing && !published) {
    const distTag = distTagFor(ctx.config, line);
    const packed = tarballOf(ctx, npm, tag);
    const tarball = join(work.out, packed);
    if (released) {
      steps.push({
        piece: 'npm',
        does: `Download ${packed} from ${tag}'s Release, and check it against its SHA256SUMS`,
        call: onRecord(ctx, `gh release download ${tag} --pattern ${packed}`, `${tag}'s ${packed}`),
        act: () => {
          const file = ctx.record.download(tag, packed, work.out);
          const sums = ctx.record.asset(tag, 'SHA256SUMS') ?? '';
          if (file === null) throw new Error(`${tag}'s Release has no ${packed}.`);
          const sum = artifactOf(file).sha256;
          if (!sums.split('\n').includes(`${sum}  ${packed}`)) {
            throw new Error(`${packed} doesn't match ${tag}'s SHA256SUMS: it isn't what the release built.`);
          }
          return sum.slice(0, 12);
        },
      });
    }
    steps.push({
      piece: 'npm',
      does: `Publish ${tag} to npm under the dist-tag ${distTag}`,
      run: ['npm', 'publish', tarball, '--tag', distTag, '--access', 'public'],
      ...(npmAuth !== null && 'says' in npmAuth ? { note: npmAuth.says } : {}),
      act: () => {
        const ran = ctx.run('npm', ['publish', tarball, '--tag', distTag, '--access', 'public'], {
          cwd: ctx.config.root,
        });
        if (ran.status !== 0) throw new Error(`npm publish failed: ${`${ran.stderr}${ran.stdout}`.trim()}`);
        return undefined;
      },
    });
  } else if (npm !== undefined && ctx.config.implicitRing && ctx.env.NPM_PUBLISH !== 'true') {
    steps.push({ piece: 'npm', does: `Publish ${tag} to npm`, skip: 'the NPM_PUBLISH switch is off' });
  }
  if (!recorded) {
    const started = ctx.record
      .deployments(environment)
      .find(
        (each) =>
          each.ref === tag &&
          each.task === 'marquee:promote' &&
          ['pending', 'queued', 'in_progress'].includes(each.state),
      );
    steps.push({
      piece: 'record',
      does: `Record ${tag} in ${environment}`,
      call: onRecord(
        ctx,
        `POST repos/${ctx.repository ?? '<repository>'}/deployments (environment ${environment}, ref ${tag}, task marquee:promote), then its status: success`,
        `a Deployment of ${tag} to ${environment}, then its status: success`,
      ),
      act: () => {
        if (started) {
          ctx.record.setDeploymentState(started.id, 'success', `${tag} is published.`);
          return `Deployment ${started.id}, made by a run that stopped before its status.`;
        }
        const manifest = ctx.record.asset(tag, 'manifest.json') ?? '';
        const deployment = ctx.record.createDeployment({
          environment,
          ref: tag,
          task: 'marquee:promote',
          payload: { release: tag, line, manifest: manifestSha(manifest) },
          description: `${tag} published from ${line}`,
          production: true,
        });
        ctx.record.setDeploymentState(deployment.id, 'success', `${tag} is published.`);
        return `Deployment ${deployment.id}.`;
      },
    });
  }
  const output = ctx.env.CHANGESETS_OUTPUT;
  if (output) {
    steps.push({
      piece: 'versioning',
      does: "Tell Changesets' action which tag was made",
      call: `${output}: {"type":"git-tag","tag":"${tag}"}`,
      act: () => {
        appendFileSync(output, `${JSON.stringify({ type: 'git-tag', tag, packageName: name })}\n`);
        return undefined;
      },
    });
  }
  return { command: 'release', says, facts, refusals, steps };
}
