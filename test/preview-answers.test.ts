import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VERSION } from '../src/version.ts';
import { FakeFly } from './fly.ts';
import { cli, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const CONFIG = [
  'repository: acme/app',
  'targets:',
  "  previews: { adapter: fly, org: acme, app: 'acme-pr-{number}', answers: acme-answers }",
  'rings:',
  '  staging: { previews: previews }',
  '  production: { after: staging }',
  '',
].join('\n');

function app(): Repo {
  const made = repo({
    'package.json': '{ "name": "acme-app", "version": "1.0.0" }\n',
    'fly.toml': "primary_region = 'yyz'\n",
    'marquee.yaml': CONFIG,
    'record.json': `${JSON.stringify({
      v: 1,
      releases: [],
      deployments: [],
      pulls: [
        {
          number: 12,
          title: 'Add the cart',
          state: 'open',
          base: 'main',
          head: 'cart',
          mergeCommit: null,
          labels: [],
        },
      ],
    })}\n`,
  });
  repos.push(made);
  return made;
}

interface Planned {
  readonly code: number;
  readonly outcome: string;
  readonly refusals: { gate: string; says: string }[];
  readonly steps: { does: string; run?: string; skipped?: boolean }[];
  readonly text: string;
}

function preview(dir: string, args: string[], fly: FakeFly, env: Record<string, string> = {}): Planned {
  const said = cli(dir, ['preview', ...args, '--json', '--record', 'file:record.json'], env, fly.runner());
  return { code: said.code, ...(JSON.parse(said.out) as Omit<Planned, 'code' | 'text'>), text: said.out };
}

const ENV = (fly: FakeFly) => ({ FLY_API_TOKEN: fly.token, MARQUEE_ANSWERS_TOKEN: 'answers-token' });

describe('answers from the preview', () => {
  it('plans the answers relay after the preview, and tells the preview where its bar is', () => {
    const lib = app();
    const said = preview(lib.dir, ['12'], new FakeFly());
    expect(said.outcome).toBe('planned');
    const runs = said.steps.map((step) => step.run ?? step.does);
    expect(runs.find((each) => each.startsWith('fly deploy --app acme-pr-12'))).toContain(
      '--env MARQUEE_ANSWERS=https://acme-answers.fly.dev/answers.js',
    );
    expect(runs.slice(-3)).toEqual([
      'fly apps create acme-answers --org acme',
      'fly secrets import --app acme-answers --stage',
      'fly deploy .marquee/answers/acme-answers --app acme-answers --remote-only --ha=false',
    ]);
  });

  it('deploys the relay with its token, the previews it serves and this version, once', () => {
    const lib = app();
    const fly = new FakeFly();
    const first = preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    expect(first.outcome).toBe('done');
    const relay = fly.apps.get('acme-answers')!;
    expect(relay.secrets).toEqual({ MARQUEE_ANSWERS_TOKEN: 'answers-token' });
    expect(relay.serves).toBe(VERSION);
    expect(first.text).not.toContain('answers-token');
    const toml = readFileSync(join(lib.dir, '.marquee/answers/acme-answers/fly.toml'), 'utf8');
    expect(toml).toContain(
      `MARQUEE_PREVIEWS = '[{"app":"acme-pr-{number}","environment":"staging/acme-pr-{number}"}]'`,
    );
    expect(toml).toContain("MARQUEE_REPOSITORY = 'acme/app'");
    expect(readFileSync(join(lib.dir, '.marquee/answers/acme-answers/Dockerfile'), 'utf8')).toContain(
      'CMD ["node", "/relay/answers.mts"]',
    );
    const planned = cli(lib.dir, ['preview', '12', '--record', 'file:record.json'], ENV(fly), fly.runner());
    expect(planned.out).toContain(
      `acme-answers runs Marquee ${VERSION}'s answers relay already, for these previews.`,
    );
    const again = preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    expect(again.steps.filter((step) => / acme-answers( |$)/.test(step.run ?? ''))).toEqual([]);
    expect(relay.deploys).toHaveLength(1);
  });

  it('deploys the relay again when it runs another version', () => {
    const lib = app();
    const fly = new FakeFly().have('acme-answers');
    fly.apps.get('acme-answers')!.serves = '0.0.1';
    const said = preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    expect(said.steps.find((step) => step.run === 'fly apps create acme-answers --org acme')).toMatchObject({
      skipped: true,
    });
    expect(fly.apps.get('acme-answers')!.serves).toBe(VERSION);
  });

  it('deploys the relay again when the previews it serves change', () => {
    const lib = app();
    const fly = new FakeFly();
    preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    const relay = fly.apps.get('acme-answers')!;
    relay.config = 'another';
    preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    expect(relay.deploys).toHaveLength(2);
    expect(relay.config).not.toBe('another');
  });

  it('refuses to act when the relay would have no token to write with', () => {
    const lib = app();
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12', '--yes'], fly, { FLY_API_TOKEN: fly.token });
    expect(said.refusals).toEqual([
      {
        gate: 'answers',
        says: "MARQUEE_ANSWERS_TOKEN isn't set, so the answers relay acme-answers couldn't write to the pull request: give the job the secret, a fine-grained token on acme/app with Pull requests: write and Deployments: read.",
      },
    ]);
    expect(fly.apps.size).toBe(0);
  });

  it('leaves the relay up when a preview goes down', () => {
    const lib = app();
    const fly = new FakeFly();
    preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    const down = preview(lib.dir, ['12', '--down', '--yes'], fly, { FLY_API_TOKEN: fly.token });
    expect(down.outcome).toBe('done');
    expect(fly.apps.has('acme-answers')).toBe(true);
    expect(fly.apps.has('acme-pr-12')).toBe(false);
  });
});
