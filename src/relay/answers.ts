import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MARKER = '<!-- marquee-answers -->';
export const MOST = 50;
const NAME = 80;
const NOTE = 500;
const PAGE = 300;
const LONGEST = 65_000;
const HEX = /^[0-9a-f]{7,40}$/;
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

export interface Speaker {
  readonly kind: 'teammate';
  readonly name: string;
}

export interface Answer {
  readonly speaker: Speaker;
  readonly works: boolean;
  readonly note: string;
  readonly commit: string | null;
  readonly address: string;
  readonly page: string;
  readonly at: string;
}

export interface Answers {
  readonly v: 1;
  readonly pull: number;
  readonly answers: readonly Answer[];
}

export interface PreviewApp {
  readonly app: string;
  readonly environment: string;
}

export interface RelayOptions {
  readonly repository: string;
  readonly previews: readonly PreviewApp[];
  readonly token: string;
  readonly version: string;
  readonly github?: string;
  readonly now?: () => Date;
  readonly perHour?: number;
}

interface Found {
  readonly pull: number;
  readonly address: string;
  readonly environment: string;
}

class Said extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const configOf = (repository: string, previews: readonly PreviewApp[]): string =>
  createHash('sha256').update(JSON.stringify({ repository, previews })).digest('hex').slice(0, 16);

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function previewOf(previews: readonly PreviewApp[], origin: string): Found | null {
  for (const each of previews) {
    const pattern = new RegExp(
      `^https://${escaped(each.app).replace('\\{number\\}', '([1-9][0-9]{0,8})')}\\.fly\\.dev$`,
    );
    const match = pattern.exec(origin);
    if (match)
      return {
        pull: Number(match[1]),
        address: `${origin}/`,
        environment: each.environment.replaceAll('{number}', match[1]!),
      };
  }
  return null;
}

const cell = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\[\]()*_~!|]/g, '\\$&')
    .replace(/#/g, '#&#8203;')
    .replace(/@/g, '@&#8203;')
    .replace(/:\/\//g, ':&#8203;//')
    .replace(/www\./gi, (www) => `${www.slice(0, 3)}&#8203;.`)
    .replace(/`/g, "'")
    .replace(/\r\n?|\n/g, '<br>');

const short = (text: string, most: number): string => {
  const chars = Array.from(text);
  return chars.length > most ? `${chars.slice(0, most - 1).join('')}…` : text;
};

function isAnswer(value: unknown): value is Answer {
  if (value === null || typeof value !== 'object') return false;
  const each = value as Record<string, unknown>;
  const speaker = (each.speaker ?? null) as Record<string, unknown> | null;
  return (
    speaker !== null &&
    typeof speaker === 'object' &&
    speaker.kind === 'teammate' &&
    typeof speaker.name === 'string' &&
    speaker.name.length <= NAME &&
    typeof each.works === 'boolean' &&
    typeof each.note === 'string' &&
    each.note.length <= NOTE &&
    (each.commit === null || (typeof each.commit === 'string' && HEX.test(each.commit))) &&
    typeof each.address === 'string' &&
    each.address.startsWith('https://') &&
    each.address.length <= PAGE &&
    typeof each.page === 'string' &&
    each.page.length <= PAGE &&
    typeof each.at === 'string' &&
    AT.test(each.at)
  );
}

export function commentOf(state: Answers): string {
  const works = state.answers.filter((each) => each.works).length;
  const not = state.answers.length - works;
  const counted = [
    works > 0 ? `${works} ${works === 1 ? 'says' : 'say'} it works` : '',
    not > 0 ? `${not} ${not === 1 ? 'says' : 'say'} it doesn't` : '',
  ].filter(Boolean);
  const rows = state.answers.map(
    (each) =>
      `| ${cell(each.speaker.name)} | ${each.works ? '✅ It works' : "❌ It doesn't"} | ${each.commit ? `\`${each.commit.slice(0, 7)}\`` : ''} | ${each.at.slice(0, 16).replace('T', ' ')} UTC | ${cell(short(each.note, 160))} |`,
  );
  return [
    MARKER,
    '### Answers from the preview',
    '',
    `${counted.join(', ')}. Names are as each person typed them.`,
    '',
    '| Who | Says | On | When | Note |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '<details><summary>As JSON, for programs</summary>',
    '',
    '```json',
    JSON.stringify(state, null, 2).replaceAll('`', '\\u0060'),
    '```',
    '',
    '</details>',
    '',
  ].join('\n');
}

export function answersIn(body: string, pull: number): Answers {
  const fenced = /```json\n([\s\S]*?)\n```/.exec(body);
  try {
    const parsed = JSON.parse(fenced?.[1] ?? '') as Answers;
    if (parsed.v === 1 && Array.isArray(parsed.answers))
      return { v: 1, pull, answers: parsed.answers.filter(isAnswer) };
  } catch {
    return { v: 1, pull, answers: [] };
  }
  return { v: 1, pull, answers: [] };
}

interface Comment {
  readonly id: number;
  readonly body?: string;
  readonly user?: { readonly login?: string };
}

function client(options: RelayOptions) {
  const base = (options.github ?? 'https://api.github.com').replace(/\/+$/, '');
  return async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const answered = await fetch(`${base}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${options.token}`,
        'content-type': 'application/json',
        'user-agent': 'marquee-answers',
        'x-github-api-version': '2022-11-28',
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {
      throw new Said(504, `GitHub didn't answer ${method} ${path}.`);
    });
    if (!answered.ok) throw new Said(502, `GitHub answered ${answered.status} to ${method} ${path}.`);
    if (answered.status === 204) return null;
    return answered.json().catch(() => {
      throw new Said(502, `GitHub's answer to ${method} ${path} wasn't JSON.`);
    });
  };
}

async function record(
  options: RelayOptions,
  found: Found,
  answer: Omit<Answer, 'commit' | 'address'>,
  login: string,
) {
  const github = client(options);
  const repo = `/repos/${options.repository}`;
  const pull = (await github('GET', `${repo}/pulls/${found.pull}`)) as {
    state?: string;
    head?: { sha?: string };
  };
  if (pull.state !== 'open')
    throw new Said(409, `Pull request #${found.pull} is closed: it takes no answers.`);
  const deployed = (await github(
    'GET',
    `${repo}/deployments?environment=${encodeURIComponent(found.environment)}&per_page=1`,
  ).catch(() => [])) as { sha?: string }[];
  const sha = deployed[0]?.sha ?? pull.head?.sha ?? null;
  const commit = sha !== null && HEX.test(sha) ? sha : null;
  let comment: Comment | undefined;
  for (let page = 1; page <= 10 && comment === undefined; page += 1) {
    const listed = (await github(
      'GET',
      `${repo}/issues/${found.pull}/comments?per_page=100&page=${page}`,
    )) as Comment[];
    comment = listed.find((each) => each.body?.startsWith(MARKER) && each.user?.login === login);
    if (listed.length < 100) break;
  }
  const before = comment
    ? answersIn(comment.body ?? '', found.pull)
    : { v: 1 as const, pull: found.pull, answers: [] };
  if (before.answers.length >= MOST)
    throw new Said(409, `Pull request #${found.pull} has ${MOST} answers already, the most it takes.`);
  const state: Answers = {
    ...before,
    answers: [...before.answers, { ...answer, commit, address: found.address }],
  };
  const body = commentOf(state);
  if (body.length > LONGEST)
    throw new Said(
      409,
      `The answers on #${found.pull} are as long as a GitHub comment can be: it takes no more.`,
    );
  if (comment) await github('PATCH', `${repo}/issues/comments/${comment.id}`, { body });
  else await github('POST', `${repo}/issues/${found.pull}/comments`, { body });
  return state;
}

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = chunk as Buffer;
    size += bytes.length;
    if (size > 16_384) throw new Said(413, 'That answer is too long.');
    chunks.push(bytes);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    throw new Said(400, 'Send the answer as JSON.');
  }
  throw new Said(400, 'Send the answer as a JSON object.');
}

function send(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(`${JSON.stringify(value)}\n`);
}

export function relay(options: RelayOptions): Server {
  const now = options.now ?? (() => new Date());
  const perHour = options.perHour ?? 30;
  const recent = new Map<string, number[]>();
  let everyone: number[] = [];
  let login: Promise<string> | null = null;
  const loginOf = (): Promise<string> => {
    login ??= client(options)('GET', '/user').then((user) => {
      const found = (user as { login?: unknown } | null)?.login;
      if (typeof found !== 'string') throw new Said(502, "GitHub didn't say whose the token is.");
      return found;
    });
    return login.catch((error: unknown) => {
      login = null;
      throw error;
    });
  };
  const queues = new Map<number, Promise<unknown>>();
  const queued = <T>(pull: number, work: () => Promise<T>): Promise<T> => {
    const next = (queues.get(pull) ?? Promise.resolve()).then(work, work);
    queues.set(
      pull,
      next.catch(() => undefined),
    );
    return next;
  };
  return createServer((req, res) => {
    let cors: Record<string, string> = { vary: 'Origin' };
    const answer = async (): Promise<void> => {
      const url = new URL(req.url ?? '/', 'http://relay');
      const origin = req.headers.origin ?? '';
      const found = previewOf(options.previews, origin);
      if (found) cors = { 'access-control-allow-origin': origin, vary: 'Origin' };
      if (url.pathname === '/version' && req.method === 'GET')
        return send(res, 200, {
          v: 1,
          marquee: options.version,
          config: configOf(options.repository, options.previews),
        });
      if (url.pathname === '/answers.js' && req.method === 'GET') {
        res.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'public, max-age=300',
          'x-content-type-options': 'nosniff',
        });
        res.end(BAR);
        return undefined;
      }
      if (url.pathname !== '/answers') throw new Said(404, 'There is nothing here.');
      if (req.method === 'OPTIONS') {
        res.writeHead(found ? 204 : 403, {
          ...cors,
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '600',
        });
        res.end();
        return undefined;
      }
      if (req.method !== 'POST') throw new Said(405, 'Send an answer with POST.');
      if (!found) throw new Said(403, "Answers come from a preview's own pages.");
      const who = String(req.headers['fly-client-ip'] ?? req.socket.remoteAddress ?? '');
      const hour = now().getTime() - 3_600_000;
      for (const [key, times] of recent) if (times.at(-1)! <= hour) recent.delete(key);
      everyone = everyone.filter((each) => each > hour);
      const times = (recent.get(who) ?? []).filter((each) => each > hour);
      if (times.length >= perHour)
        throw new Said(429, 'That is a lot of answers in an hour: try again later.');
      if (everyone.length >= perHour * 10)
        throw new Said(429, 'The relay has taken all the answers it takes in an hour: try again later.');
      recent.set(who, [...times, now().getTime()]);
      everyone.push(now().getTime());
      const body = await bodyOf(req);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (typeof body.works !== 'boolean')
        throw new Said(400, 'Say whether it works: works is true or false.');
      if (name === '' || name.length > NAME)
        throw new Said(400, `Give your name, in ${NAME} characters at most.`);
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (note.length > NOTE) throw new Said(400, `Keep the note to ${NOTE} characters.`);
      const page =
        typeof body.page === 'string' && body.page.length <= PAGE && body.page.startsWith(found.address)
          ? body.page
          : found.address;
      const me = await loginOf();
      const state = await queued(found.pull, () =>
        record(
          options,
          found,
          {
            speaker: { kind: 'teammate', name },
            works: body.works as boolean,
            note,
            page,
            at: now().toISOString(),
          },
          me,
        ),
      );
      send(
        res,
        201,
        {
          v: 1,
          ok: true,
          pull: found.pull,
          answers: state.answers.length,
          says: `Thank you, ${name}: your answer is on pull request #${found.pull}.`,
        },
        cors,
      );
      return undefined;
    };
    answer().catch((error: unknown) => {
      const status = error instanceof Said ? error.status : 500;
      const says =
        error instanceof Said ? error.message : 'The relay stopped on something it did not expect.';
      if (!res.headersSent) send(res, status, { v: 1, ok: false, error: { says } }, cors);
      else res.end();
    });
  });
}

export const BAR = `(() => {
  const script = document.currentScript;
  if (!script || !script.src) return;
  const relay = new URL(script.src).origin;
  const remembered = () => { try { return localStorage.getItem('marquee-answers-name') || ''; } catch { return ''; } };
  const remember = (name) => { try { localStorage.setItem('marquee-answers-name', name); } catch {} };
  const start = () => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = \`<style>
:host { all: initial; }
* { box-sizing: border-box; font: 14px/1.4 system-ui, sans-serif; }
.box { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; color-scheme: light dark; color: CanvasText; }
.open, button { cursor: pointer; border-radius: 8px; border: 1px solid GrayText; padding: 8px 12px; background: Canvas; color: CanvasText; }
.open { box-shadow: 0 2px 8px rgb(0 0 0 / 25%); }
form { width: min(320px, calc(100vw - 32px)); margin-top: 8px; padding: 12px; border-radius: 12px; border: 1px solid GrayText; background: Canvas; box-shadow: 0 4px 16px rgb(0 0 0 / 25%); display: grid; gap: 8px; }
form[hidden] { display: none; }
label { display: grid; gap: 4px; }
input, textarea { width: 100%; padding: 6px 8px; border-radius: 6px; border: 1px solid GrayText; background: Canvas; color: CanvasText; }
textarea { min-height: 56px; resize: vertical; }
.row { display: flex; gap: 8px; }
.row button { flex: 1; }
.works { border-color: #1a7f37; }
.not { border-color: #cf222e; }
p { margin: 0; min-height: 1.4em; }
</style>
<div class="box">
  <button class="open" type="button" aria-expanded="false">Does it work?</button>
  <form hidden>
    <label>Your name <input name="name" required maxlength="${NAME}" autocomplete="name"></label>
    <label>What you saw (optional) <textarea name="note" maxlength="${NOTE}"></textarea></label>
    <div class="row">
      <button class="works" type="button" data-works="yes">It works</button>
      <button class="not" type="button" data-works="no">It doesn't</button>
    </div>
    <p role="status" aria-live="polite"></p>
  </form>
</div>\`;
    const open = root.querySelector('.open');
    const form = root.querySelector('form');
    const input = root.querySelector('input');
    const note = root.querySelector('textarea');
    const status = root.querySelector('p');
    input.value = remembered();
    open.addEventListener('click', () => {
      form.hidden = !form.hidden;
      open.setAttribute('aria-expanded', String(!form.hidden));
      if (!form.hidden) input.focus();
    });
    form.addEventListener('submit', (event) => event.preventDefault());
    const say = async (works) => {
      const name = input.value.trim();
      if (!name) { status.textContent = 'Give your name first.'; input.focus(); return; }
      remember(name);
      status.textContent = 'Sending…';
      try {
        const sent = await fetch(relay + '/answers', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ works, name, note: note.value, page: location.href }),
        });
        const said = await sent.json();
        status.textContent = said.ok ? said.says : said.error.says;
        if (said.ok) note.value = '';
      } catch {
        status.textContent = 'Your answer did not reach the pull request: try again.';
      }
    };
    for (const button of root.querySelectorAll('[data-works]'))
      button.addEventListener('click', () => say(button.dataset.works === 'yes'));
    document.body.appendChild(host);
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
`;

const invoked = process.argv[1] ? realpathSync(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const previews = JSON.parse(env.MARQUEE_PREVIEWS ?? '[]') as PreviewApp[];
  if (!env.MARQUEE_ANSWERS_TOKEN || !env.MARQUEE_REPOSITORY || previews.length === 0) {
    process.stderr.write(
      'The answers relay needs MARQUEE_ANSWERS_TOKEN, MARQUEE_REPOSITORY and MARQUEE_PREVIEWS: it stops.\n',
    );
    process.exit(1);
  }
  relay({
    repository: env.MARQUEE_REPOSITORY ?? '',
    previews,
    token: env.MARQUEE_ANSWERS_TOKEN ?? '',
    version: env.MARQUEE_VERSION ?? '',
  }).listen(Number(env.PORT ?? 8080), '0.0.0.0');
}
