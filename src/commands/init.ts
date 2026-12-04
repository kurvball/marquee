import { existsSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { Document, isMap, isSeq } from 'yaml';
import { CONFIG_FILE, configFrom } from '../config/load.ts';
import { MarqueeError } from '../errors.ts';
import { Git } from '../git.ts';
import type { JsonObject } from '../json.ts';
import type { Plan, Refusal } from '../plan.ts';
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
  return `# yaml-language-server: $schema=${SCHEMA}\n${text.replace(/(\b(?:at|since): )\[ ([^\]]*) \]/g, '$1[$2]')}`;
}

function said(found: Found): string {
  const where = `${found.what} (${found.from})`;
  const becomes = found.becomes === null ? `${where}: left as it is.` : `${where}: ${found.becomes}.`;
  return found.note === undefined ? `  ${becomes}` : `  ${becomes} ${found.note}`;
}

export function initPlan(cwd: string, run: Runner, explicit?: string): Plan {
  const here = new Git(cwd, run);
  if (!here.ok(['rev-parse', '--show-toplevel']))
    throw new MarqueeError('usage', `${cwd} isn't in a git repository: marquee init reads one.`);
  const root = here.out(['rev-parse', '--show-toplevel']);
  const git = new Git(root, run);
  const head = run('git', ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { cwd: root });
  const main =
    head.status === 0 ? head.stdout.trim().replace(/^origin\//, '') : (git.currentBranch() ?? 'main');
  const detected = detect({
    root,
    files: git.lines(['ls-files']),
    remote: git.remoteBranches(),
    main,
    manager: managerIn(root),
  });
  const file = explicit === undefined ? resolve(root, CONFIG_FILE) : resolve(cwd, explicit);
  const shown = relative(cwd, file) || CONFIG_FILE;
  configFrom(file, detected.config);
  const text = yamlOf(detected.config);
  const taken = detected.found.filter((each) => each.becomes !== null);
  const left = detected.found.filter((each) => each.becomes === null);
  const says = [
    detected.read.length === 0
      ? 'There is no package.json and no workflow in .github/workflows to read.'
      : `Marquee read ${detected.read.join(', ')}.`,
    ...(taken.length > 0 ? ['It takes over:', ...taken.map(said)] : ['It found nothing it releases.']),
    ...(left.length > 0 ? ['It leaves these for you:', ...left.map(said)] : []),
    `${shown}:\n${text.trimEnd().replace(/^(?=.)/gm, '    ')}`,
  ];
  const refusals: Refusal[] = existsSync(file)
    ? [
        {
          gate: 'init',
          says: `${shown} is already here. init writes a new file only: move it aside to start again.`,
        },
      ]
    : [];
  return {
    command: 'init',
    says,
    facts: {
      config: text,
      found: detected.found.map((each) => ({ ...each }) as JsonObject),
    },
    refusals,
    steps: [
      {
        piece: 'init',
        does: `Write ${shown}`,
        note: 'Then marquee check --at pr runs its gates, and marquee release without --yes shows what a release does.',
        act: () => {
          writeFileSync(file, text);
          return `Wrote ${shown}.`;
        },
      },
    ],
  };
}
