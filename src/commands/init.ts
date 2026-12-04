import { existsSync, lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { Document, isMap, isSeq } from 'yaml';
import { CONFIG_FILE, configFrom } from '../config/load.ts';
import { MarqueeError } from '../errors.ts';
import { Git } from '../git.ts';
import type { JsonObject } from '../json.ts';
import type { Plan, Refusal, Step } from '../plan.ts';
import { detect, type Found } from '../pieces/detect.ts';
import { managerIn } from '../pm.ts';
import type { Runner } from '../shell.ts';

const SCHEMA = 'https://marquee.kurvball.ca/schema/v1/config.schema.json';

export function yamlOf(config: Record<string, unknown>): string {
  const document = new Document(config);
  const flow = (path: readonly string[]): void => {
    const node = document.getIn(path, true);
    if (isMap(node)) for (const pair of node.items) if (isMap(pair.value)) pair.value.flow = true;
    if (isSeq(node)) for (const item of node.items) if (isMap(item)) item.flow = true;
  };
  flow(['units']);
  flow(['gates']);
  flow(['family']);
  const since = document.getIn(['docs', 'since'], true);
  if (isSeq(since)) since.flow = true;
  const text = document.toString({ lineWidth: 0, flowCollectionPadding: true });
  const tight = text.replace(/^([^'"\n]*\b(?:at|since): )\[ ([^\]'"\n]*) \]/gm, '$1[$2]');
  return `# yaml-language-server: $schema=${SCHEMA}\n${tight}`;
}

function said(found: Found): string {
  const where = `${found.what} (${found.from})`;
  const becomes = found.becomes === null ? `${where}: left as it is.` : `${where}: ${found.becomes}.`;
  return found.note === undefined ? `  ${becomes}` : `  ${becomes} ${found.note}`;
}

function mainOf(git: Git, found: Found[]): string {
  const head = git.ok(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])
    ? git.out(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).replace(/^origin\//, '')
    : null;
  if (head !== null) return head;
  const remote = git.remoteBranches();
  const local = git.localBranches();
  const named = ['main', 'master'].find((name) => remote.includes(name) || local.includes(name));
  if (named !== undefined) return named;
  const current = git.currentBranch();
  if (current === 'main') return current;
  if (current === null) {
    found.push({
      what: 'The main branch',
      from: 'git',
      becomes: null,
      note: 'origin names no default branch, there is no main or master, and HEAD is on no branch: set `lines.main`, or it is main.',
    });
    return 'main';
  }
  found.push({
    what: `The branch ${current}, as main`,
    from: 'git',
    becomes: `lines.main: ${current}`,
    note: 'origin names no default branch, and there is no main or master: check `lines.main`.',
  });
  return current;
}

function there(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

export function initPlan(cwd: string, run: Runner, explicit?: string): Plan {
  const here = new Git(cwd, run);
  if (!here.ok(['rev-parse', '--show-toplevel']))
    throw new MarqueeError('usage', `${cwd} isn't in a git repository: marquee init reads one.`);
  const root = here.out(['rev-parse', '--show-toplevel']);
  const git = new Git(root, run);
  const found: Found[] = [];
  const detected = detect(
    {
      root,
      files: git.lines(['-c', 'core.quotePath=false', 'ls-files']),
      remote: git.remoteBranches(),
      main: mainOf(git, found),
      manager: managerIn(root),
    },
    found,
  );
  const file = explicit === undefined ? resolve(root, CONFIG_FILE) : resolve(cwd, explicit);
  const shown = relative(cwd, file) || CONFIG_FILE;
  try {
    configFrom(resolve(root, CONFIG_FILE), detected.config);
  } catch (error) {
    throw new MarqueeError(
      'failed',
      `init's own draft isn't a valid marquee.yaml, which is a bug in init: ${(error as Error).message}`,
    );
  }
  const empty = Object.keys(detected.config).length === 0;
  const text = yamlOf(detected.config);
  const taken = detected.found.filter((each) => each.becomes !== null);
  const left = detected.found.filter((each) => each.becomes === null);
  const says = [
    detected.read.length === 0
      ? 'There is no package.json and no workflow in .github/workflows to read.'
      : `Marquee read ${detected.read.join(', ')}.`,
    ...(taken.length > 0 ? ['It takes over:', ...taken.map(said)] : ['It found nothing it releases.']),
    ...(left.length > 0 ? ['It leaves these for you:', ...left.map(said)] : []),
    empty
      ? 'There is nothing to write: start marquee.yaml by hand, from the config reference.'
      : `${shown}:\n${text.trimEnd().replace(/^(?=.)/gm, '    ')}`,
  ];
  const refusals: Refusal[] = [];
  const real = (path: string): string => (existsSync(path) ? realpathSync(path) : path);
  if (real(dirname(file)) !== real(root))
    refusals.push({
      gate: 'init',
      says: `${shown} isn't at the repository's root, where the paths init writes start: name a file there.`,
    });
  else if (there(file))
    refusals.push({
      gate: 'init',
      says: `${shown} is already here. init writes a new file only: move it aside to start again.`,
    });
  const steps: Step[] = empty
    ? []
    : [
        {
          piece: 'init',
          does: `Write ${shown}`,
          note: 'Then marquee check --at pr runs its gates, and marquee release without --yes shows what a release does.',
          act: () => {
            writeFileSync(file, text, { flag: 'wx' });
            return `Wrote ${shown}.`;
          },
        },
      ];
  return {
    command: 'init',
    says,
    facts: {
      config: text,
      found: detected.found.map((each) => ({ ...each }) as JsonObject),
    },
    refusals,
    steps,
  };
}
