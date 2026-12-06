import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { answersIn, commentOf, MARKER, previewOf, relay } from '../src/relay/answers.ts';

interface FakeComment {
  id: number;
  body: string;
}

class FakeGitHub {
  readonly calls: string[] = [];
  readonly comments: FakeComment[] = [];
  state = 'open';
  deployed: string | null = 'd'.repeat(40);
  tokens: string[] = [];
  server: Server | null = null;

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      let text = '';
      req.on('data', (chunk) => (text += String(chunk)));
      req.on('end', () => {
        const url = new URL(req.url ?? '/', 'http://github');
        this.calls.push(`${req.method} ${url.pathname}${url.search}`);
        this.tokens.push(String(req.headers.authorization));
        const reply = (status: number, value: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(value));
        };
        const path = url.pathname.replace('/repos/acme/app', '');
        if (req.method === 'GET' && path === '/pulls/12')
          return reply(200, { number: 12, state: this.state, head: { sha: 'h'.repeat(40) } });
        if (req.method === 'GET' && path === '/deployments')
          return reply(200, this.deployed ? [{ sha: this.deployed }] : []);
        if (req.method === 'GET' && path === '/issues/12/comments')
          return reply(200, [{ id: 1, body: 'Looks good to me.' }, ...this.comments]);
        if (req.method === 'POST' && path === '/issues/12/comments') {
          const made = { id: 100 + this.comments.length, body: (JSON.parse(text) as { body: string }).body };
          this.comments.push(made);
          return reply(201, made);
        }
        const patched = /^\/issues\/comments\/(\d+)$/.exec(path);
        if (req.method === 'PATCH' && patched) {
          const found = this.comments.find((each) => each.id === Number(patched[1]))!;
          found.body = (JSON.parse(text) as { body: string }).body;
          return reply(200, found);
        }
        return reply(404, { message: 'Not Found' });
      });
    });
    await new Promise<void>((done) => this.server!.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
}

const running: Server[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((each) => new Promise((done) => each.close(done))));
});

const PREVIEWS = [{ app: 'acme-pr-{number}', environment: 'staging/acme-pr-{number}' }];
const ORIGIN = 'https://acme-pr-12.fly.dev';

async function started(perHour?: number): Promise<{ github: FakeGitHub; at: string }> {
  const github = new FakeGitHub();
  const api = await github.start();
  running.push(github.server!);
  const server = relay({
    repository: 'acme/app',
    previews: PREVIEWS,
    token: 'answers-token',
    version: '1.1.0',
    github: api,
    now: () => new Date('2026-12-06T14:02:11Z'),
    ...(perHour !== undefined && { perHour }),
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  running.push(server);
  return { github, at: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const answer = (at: string, body: unknown, origin = ORIGIN) =>
  fetch(`${at}/answers`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });

const stateOf = (github: FakeGitHub) => answersIn(github.comments[0]!.body, 12);

describe('the answers relay', () => {
  it('writes an answer on the pull request as one comment, with its JSON for programs', async () => {
    const { github, at } = await started();
    const sent = await answer(at, { works: true, name: 'Sam Rivera', page: `${ORIGIN}/cart` });
    expect(sent.status).toBe(201);
    expect(sent.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await sent.json()).toEqual({
      v: 1,
      ok: true,
      pull: 12,
      answers: 1,
      says: 'Thank you, Sam Rivera: your answer is on pull request #12.',
    });
    expect(github.comments).toHaveLength(1);
    expect(github.comments[0]!.body.startsWith(MARKER)).toBe(true);
    const state = stateOf(github);
    const validate = validatorFor('answers');
    expect(validate(state), JSON.stringify(validate.errors)).toBe(true);
    expect(state.answers).toEqual([
      {
        speaker: { kind: 'teammate', name: 'Sam Rivera' },
        works: true,
        note: '',
        commit: 'd'.repeat(40),
        address: `${ORIGIN}/`,
        page: `${ORIGIN}/cart`,
        at: '2026-12-06T14:02:11.000Z',
      },
    ]);
    expect(github.tokens.every((each) => each === 'Bearer answers-token')).toBe(true);
  });

  it('adds each answer to the same comment, and counts both kinds', async () => {
    const { github, at } = await started();
    await answer(at, { works: true, name: 'Sam' });
    const second = await answer(at, { works: false, name: 'Noor', note: 'The total stays at zero.' });
    expect(second.status).toBe(201);
    expect(github.comments).toHaveLength(1);
    expect(stateOf(github).answers.map((each) => [each.speaker.name, each.works, each.note])).toEqual([
      ['Sam', true, ''],
      ['Noor', false, 'The total stays at zero.'],
    ]);
    expect(github.comments[0]!.body).toContain("1 says it works, 1 says it doesn't.");
    expect(github.calls.filter((each) => each.startsWith('PATCH'))).toEqual([
      'PATCH /repos/acme/app/issues/comments/100',
    ]);
  });

  it("takes the pull request's head when its preview has no Deployment", async () => {
    const { github, at } = await started();
    github.deployed = null;
    await answer(at, { works: true, name: 'Sam' });
    expect(stateOf(github).answers[0]!.commit).toBe('h'.repeat(40));
  });

  it('refuses an answer from a page that is not a preview, without a name, or once the pull request closed', async () => {
    const { github, at } = await started();
    const elsewhere = await answer(at, { works: true, name: 'Sam' }, 'https://example.com');
    expect(elsewhere.status).toBe(403);
    expect(elsewhere.headers.get('access-control-allow-origin')).toBeNull();
    expect((await answer(at, { works: true, name: ' ' })).status).toBe(400);
    expect((await answer(at, { works: 'yes', name: 'Sam' })).status).toBe(400);
    expect((await answer(at, { works: true, name: 'Sam', note: 'x'.repeat(501) })).status).toBe(400);
    github.state = 'closed';
    const closed = await answer(at, { works: true, name: 'Sam' });
    expect(closed.status).toBe(409);
    expect(await closed.json()).toEqual({
      v: 1,
      ok: false,
      error: { says: 'Pull request #12 is closed: it takes no answers.' },
    });
    expect(github.comments).toEqual([]);
  });

  it('keeps one client to its share of answers an hour', async () => {
    const { at } = await started(2);
    expect((await answer(at, { works: true, name: 'Sam' })).status).toBe(201);
    expect((await answer(at, { works: true, name: 'Sam' })).status).toBe(201);
    expect((await answer(at, { works: true, name: 'Sam' })).status).toBe(429);
  });

  it('answers the browser’s preflight only for a preview, and serves its bar and version', async () => {
    const { at } = await started();
    const preflight = await fetch(`${at}/answers`, { method: 'OPTIONS', headers: { origin: ORIGIN } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-methods')).toBe('POST');
    expect(
      (await fetch(`${at}/answers`, { method: 'OPTIONS', headers: { origin: 'https://x.dev' } })).status,
    ).toBe(403);
    const bar = await fetch(`${at}/answers.js`);
    expect(bar.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await bar.text()).toContain("It doesn't");
    expect(await (await fetch(`${at}/version`)).json()).toEqual({
      v: 1,
      marquee: '1.1.0',
      repository: 'acme/app',
    });
  });
});

describe('the answers comment', () => {
  it('finds the pull request from the preview’s own address only', () => {
    expect(previewOf(PREVIEWS, ORIGIN)).toEqual({
      pull: 12,
      address: `${ORIGIN}/`,
      environment: 'staging/acme-pr-12',
    });
    expect(previewOf(PREVIEWS, 'https://acme-pr-12.fly.dev.example.com')).toBeNull();
    expect(previewOf(PREVIEWS, 'https://acme-pr-0.fly.dev')).toBeNull();
    expect(previewOf(PREVIEWS, 'http://acme-pr-12.fly.dev')).toBeNull();
  });

  it('keeps what people typed from breaking the table, the JSON block, or pinging anyone', () => {
    const body = commentOf({
      v: 1,
      pull: 12,
      answers: [
        {
          speaker: { kind: 'teammate', name: '@octocat | <b>' },
          works: false,
          note: 'Line one\n```\nstill a note',
          commit: null,
          address: `${ORIGIN}/`,
          page: `${ORIGIN}/`,
          at: '2026-12-06T14:02:11.000Z',
        },
      ],
    });
    expect(body).toContain(
      "| @&#8203;octocat \\| &lt;b&gt; | ❌ It doesn't |  | 2026-12-06 14:02 UTC | Line one<br>'''<br>still a note |",
    );
    expect(answersIn(body, 12).answers[0]!.note).toBe('Line one\n```\nstill a note');
  });
});
