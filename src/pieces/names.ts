import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TOKEN = /[\p{L}\p{N}_]+/gu;
const NO_COMMIT = /^0+$/;

export interface Text {
  where: string;
  text: string;
}

export interface Guard {
  root: string;
  reserved: ReadonlySet<string>;
  eventPath?: string;
  stdin?: () => string;
}

export interface Said {
  code: number;
  out: string;
  err: string;
}

interface GitHubEvent {
  pull_request?: {
    title?: string;
    body?: string | null;
    head?: { ref?: string; sha?: string };
    base?: { sha?: string };
  };
  before?: string;
  after?: string;
  ref?: string;
  repository?: { default_branch?: string };
}

export const hashOf = (word: string): string => createHash('sha256').update(word.toLowerCase()).digest('hex');

const plain = (token: string): string => token.normalize('NFD').replace(/\p{M}/gu, '');

export function piecesOf(token: string): string[] {
  const word = plain(token);
  const pieces = word
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}]+|\s+/u)
    .filter((piece) => piece !== '');
  const forms = [word, ...pieces];
  return [
    ...new Set([...forms, ...forms.filter((form) => /s$/i.test(form)).map((form) => form.slice(0, -1))]),
  ];
}

export function placesIn({ where, text }: Text, reserved: ReadonlySet<string>): string[] {
  return text
    .split('\n')
    .flatMap((line, i) =>
      [...line.matchAll(TOKEN)]
        .filter((match) => piecesOf(match[0]).some((piece) => reserved.has(hashOf(piece))))
        .map((match) => `${where}:${i + 1}:${match.index + 1}`),
    );
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const succeeds = (root: string, args: string[]): boolean => {
  try {
    git(root, args);
    return true;
  } catch {
    return false;
  }
};

function trackedFiles(options: Guard): Text[] {
  return git(options.root, ['ls-files', '-z'])
    .split('\0')
    .filter((file) => file !== '' && existsSync(join(options.root, file)))
    .flatMap((file) => {
      const text = readFileSync(join(options.root, file), 'utf8');
      const path = { where: `${file} (its path)`, text: file };
      return text.includes('\0') ? [path] : [path, { where: file, text }];
    });
}

export function commitsIn(root: string, range: string[]): Text[] {
  if (range.length === 0) return [];
  const hashes = git(root, ['rev-list', ...range])
    .split('\n')
    .filter(Boolean);
  return hashes.flatMap((hash) => {
    const short = hash.slice(0, 7);
    const message = git(root, ['log', '-1', '--format=%B', hash]);
    const patch = git(root, [
      '-c',
      'core.quotePath=false',
      'show',
      '-m',
      '--first-parent',
      '--format=',
      '--unified=0',
      '--no-color',
      '--no-ext-diff',
      '-M',
      hash,
    ]);
    const texts: Text[] = [{ where: `commit ${short} message`, text: message }];
    let file = '';
    for (const line of patch.split('\n')) {
      if (line.startsWith('+++ ')) {
        file = line.replace(/^\+\+\+ (b\/)?/, '');
        if (file !== '/dev/null') texts.push({ where: `commit ${short} path`, text: file });
      } else if (line.startsWith('rename to ')) {
        texts.push({ where: `commit ${short} path`, text: line.slice('rename to '.length) });
      } else if (line.startsWith('+') && !line.startsWith('+++')) {
        texts.push({ where: `commit ${short} adds to ${file}`, text: line.slice(1) });
      }
    }
    return texts;
  });
}

export function rangeOf(
  root: string,
  from: string | undefined,
  to: string | undefined,
  ref?: string,
): string[] {
  if (!to || NO_COMMIT.test(to)) return [];
  if (from && !NO_COMMIT.test(from) && succeeds(root, ['cat-file', '-e', `${from}^{commit}`])) {
    return [`${from}..${to}`];
  }
  const others = git(root, ['for-each-ref', '--format=%(refname)', 'refs/remotes/origin'])
    .split('\n')
    .filter((name) => name !== '' && !name.endsWith('/HEAD') && name !== `refs/remotes/origin/${ref ?? ''}`);
  return [to, '--not', ...others];
}

function eventTexts(options: Guard): Text[] {
  if (!options.eventPath) throw new Error('--event reads GITHUB_EVENT_PATH, which GitHub Actions sets.');
  const event = JSON.parse(readFileSync(options.eventPath, 'utf8')) as GitHubEvent;
  const pr = event.pull_request;
  if (pr) {
    const commits = commitsIn(options.root, rangeOf(options.root, pr.base?.sha, pr.head?.sha, pr.head?.ref));
    if (!commits.some((text) => text.where.endsWith(' message'))) {
      throw new Error(
        "The pull request's commits couldn't be read: its range from the base to the head held none.",
      );
    }
    return [
      { where: 'pull request title', text: pr.title ?? '' },
      { where: 'pull request body', text: pr.body ?? '' },
      { where: 'branch name', text: pr.head?.ref ?? '' },
      ...commits,
    ];
  }
  if (event.after) {
    const ref = event.ref?.replace(/^refs\/heads\//, '');
    return commitsIn(options.root, rangeOf(options.root, event.before, event.after, ref));
  }
  const main = event.repository?.default_branch ?? 'main';
  return commitsIn(options.root, [`origin/${main}..HEAD`]);
}

function verdict(texts: Text[], what: string, reserved: ReadonlySet<string>): Said {
  if (texts.length === 0) return { code: 0, out: `Nothing to check: ${what} holds no text.\n`, err: '' };
  const found = texts.flatMap((text) => placesIn(text, reserved));
  const commits = texts.filter((text) => text.where.endsWith(' message')).length;
  const counted =
    commits > 0 ? `${texts.length} texts, from ${commits} commits and more` : `${texts.length} texts`;
  if (found.length === 0) return { code: 0, out: `No reserved names in ${counted}: ${what}.\n`, err: '' };
  const lines = found.map((place) => `${place} uses a name reserved for a private project.`);
  const advice = 'Reword each with a neutral name. AGENTS.md says why some names are reserved.';
  return { code: 1, out: '', err: `${[...lines, '', advice].join('\n')}\n` };
}

const USAGE = [
  'Usage: marquee names [--event | --commits <range> | --history | --stdin]',
  '  With no option, it checks every tracked file and its path.',
  '  --event     in GitHub Actions: the pull request title, body and branch, and every commit in it, or the pushed commits',
  '  --commits   every commit in a range (origin/main..HEAD by default): its message, the paths it touches, the lines it adds',
  '  --history   every commit on every branch, as --commits does: run it before the repository goes public',
  '  --stdin     the text given on standard input, such as a title and a body before they are sent',
].join('\n');

export function guard(args: string[], options: Guard): Said {
  const [mode, value] = args;
  if (mode === undefined)
    return verdict(trackedFiles(options), 'the tracked files and their paths', options.reserved);
  if (mode === '--event')
    return verdict(eventTexts(options), 'the event’s titles, bodies, branches and commits', options.reserved);
  if (mode === '--commits') {
    const range = value ?? 'origin/main..HEAD';
    let texts: Text[];
    try {
      texts = commitsIn(options.root, [range]);
    } catch {
      return {
        code: 2,
        out: '',
        err: `git can't read the commits in ${range}: give a range it knows, such as origin/main..HEAD.\n`,
      };
    }
    return verdict(texts, `the commits in ${range}`, options.reserved);
  }
  if (mode === '--history')
    return verdict(commitsIn(options.root, ['--all']), 'every commit on every branch', options.reserved);
  if (mode === '--stdin' && options.stdin)
    return verdict([{ where: 'stdin', text: options.stdin() }], 'the text given', options.reserved);
  return { code: 2, out: '', err: `${USAGE}\n` };
}
