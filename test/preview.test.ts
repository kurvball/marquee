import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { FakeFly } from './fly.ts';
import { cli, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const CONFIG = [
  'targets:',
  '  previews:',
  '    adapter: fly',
  '    org: acme',
  "    app: 'acme-pr-{number}'",
  '    custody: staging',
  '    secrets: [DATABASE_URL, SIGNING_PEM]',
  "    smoke: 'test -n {url}'",
  'rings:',
  '  staging: { previews: previews }',
  '  production: { after: staging }',
  'custody:',
  '  staging: { adapter: env }',
  '',
].join('\n');

const pull = (number: number, state = 'open') => ({
  number,
  title: 'Add the cart',
  state,
  base: 'main',
  head: 'cart',
  mergeCommit: null,
  labels: [],
});

function app(config = CONFIG, pulls = [pull(12)]): Repo {
  const made = repo({
    'package.json': '{ "name": "acme-app", "version": "1.0.0" }\n',
    'fly.toml': "app = 'acme-app'\nprimary_region = 'yyz'\n",
    'marquee.yaml': config,
    'record.json': `${JSON.stringify({ v: 1, releases: [], deployments: [], pulls })}\n`,
  });
  repos.push(made);
  return made;
}

interface Planned {
  readonly code: number;
  readonly outcome: string;
  readonly facts: Record<string, unknown>;
  readonly refusals: { gate: string; says: string }[];
  readonly steps: { does: string; run?: string; note?: string; skipped?: boolean; done: boolean }[];
  readonly text: string;
}

const SECRETS = {
  DATABASE_URL: ' "postgres://preview#main" ',
  SIGNING_PEM: '-----BEGIN KEY-----\n  line two\n-----END KEY-----\n',
};

function preview(dir: string, args: string[], fly: FakeFly, env: Record<string, string> = {}): Planned {
  const said = cli(dir, ['preview', ...args, '--json', '--record', 'file:record.json'], env, fly.runner());
  const json = JSON.parse(said.out) as Omit<Planned, 'code' | 'text'>;
  const validate = validatorFor('plan');
  expect(validate(json), JSON.stringify(validate.errors)).toBe(true);
  return { code: said.code, ...json, text: said.out };
}

const deployments = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, 'record.json'), 'utf8')) as { deployments: Record<string, unknown>[] })
    .deployments;

describe('marquee preview', () => {
  it('plans a pull request’s preview without reaching Fly when there is no token', () => {
    const lib = app();
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12'], fly);
    expect(said.code).toBe(0);
    expect(said.outcome).toBe('planned');
    expect(said.facts).toMatchObject({
      ring: 'staging',
      pull: 12,
      commit: lib.git('rev-parse', 'HEAD'),
      previews: [
        {
          target: 'previews',
          app: 'acme-pr-12',
          address: 'https://acme-pr-12.fly.dev/',
          environment: 'staging/acme-pr-12',
        },
      ],
    });
    expect(said.steps.map((step) => step.run ?? step.does)).toEqual([
      'fly apps create acme-pr-12 --org acme',
      'fly secrets import --app acme-pr-12 --stage',
      `fly deploy --app acme-pr-12 --config fly.toml --remote-only --ha=false --image-label pr-12-${lib.git('rev-parse', 'HEAD').slice(0, 12)} --env MARQUEE_PULL_REQUEST=12 --env MARQUEE_COMMIT=${lib.git('rev-parse', 'HEAD')}`,
      'test -n https://acme-pr-12.fly.dev/',
      `Record https://acme-pr-12.fly.dev/ as #12's preview, a Deployment of ${lib.git('rev-parse', 'HEAD').slice(0, 12)} in staging/acme-pr-12`,
    ]);
    expect(said.steps[0]!.note).toContain("can't ask Fly which apps are there without FLY_API_TOKEN");
    expect(fly.calls).toEqual([]);
  });

  it('refuses to act without FLY_API_TOKEN, and reaches nothing', () => {
    const lib = app();
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12', '--yes'], fly, SECRETS);
    expect(said.code).toBe(1);
    expect(said.refusals).toEqual([
      {
        gate: 'fly',
        says: "FLY_API_TOKEN isn't set, so Marquee can't reach Fly: give the job the secret, an org token for acme (fly tokens create org).",
      },
    ]);
    expect(fly.calls).toEqual([]);
    expect(deployments(lib.dir)).toEqual([]);
  });

  it('brings the preview up on Fly, hands it its secrets on stdin, and records its address', () => {
    const lib = app();
    const fly = new FakeFly();
    const env = { FLY_API_TOKEN: fly.token, GH_TOKEN: 'gh-token', ...SECRETS };
    const said = preview(lib.dir, ['12', '--yes'], fly, env);
    expect(said.outcome).toBe('done');
    const made = fly.apps.get('acme-pr-12')!;
    expect(made.org).toBe('acme');
    expect(made.secrets).toEqual(SECRETS);
    expect(made.deploys).toHaveLength(1);
    expect(said.text).not.toContain('postgres://preview');
    expect(fly.leaked).toEqual([]);
    expect(deployments(lib.dir)).toEqual([
      expect.objectContaining({
        environment: 'staging/acme-pr-12',
        ref: lib.git('rev-parse', 'HEAD'),
        task: 'marquee:preview',
        payload: { pull: 12, app: 'acme-pr-12', address: 'https://acme-pr-12.fly.dev/', target: 'previews' },
        state: 'success',
        url: 'https://acme-pr-12.fly.dev/',
      }),
    ]);
  });

  it('deploys a new commit to the app that is there, and keeps only the newest preview live', () => {
    const lib = app();
    const fly = new FakeFly();
    const env = { FLY_API_TOKEN: fly.token, ...SECRETS };
    preview(lib.dir, ['12', '--yes'], fly, env);
    lib.commit('More of the cart', { 'cart.txt': 'more\n' });
    const said = preview(lib.dir, ['12', '--yes'], fly, env);
    expect(said.outcome).toBe('done');
    expect(said.steps[0]).toMatchObject({ skipped: true, note: 'Skipped: acme-pr-12 is already there.' });
    expect(said.steps[2]!.does).toBe(
      "Mark the Deployment of #12's preview in staging/acme-pr-12 inactive, before the app changes",
    );
    expect(fly.apps.get('acme-pr-12')!.deploys).toHaveLength(2);
    expect(deployments(lib.dir).map((each) => each.state)).toEqual(['inactive', 'success']);
  });

  it('leaves no preview live when the smoke fails on a new commit', () => {
    const lib = app();
    const fly = new FakeFly();
    const env = { FLY_API_TOKEN: fly.token, ...SECRETS };
    preview(lib.dir, ['12', '--yes'], fly, env);
    lib.commit('Break the smoke', { 'marquee.yaml': CONFIG.replace("'test -n {url}'", "'test -z {url}'") });
    const said = preview(lib.dir, ['12', '--yes'], fly, env);
    expect(said.code).toBe(1);
    expect(said.outcome).toBe('failed');
    expect(fly.apps.get('acme-pr-12')!.deploys).toHaveLength(2);
    expect(deployments(lib.dir).map((each) => each.state)).toEqual(['inactive']);
  });

  it('refuses a preview for a pull request that merged, or one the record lacks', () => {
    const lib = app(CONFIG, [pull(12, 'merged')]);
    const fly = new FakeFly();
    expect(preview(lib.dir, ['12'], fly).refusals).toEqual([
      {
        gate: 'preview',
        says: '#12 is merged, so it gets no preview: marquee preview 12 --down takes one down.',
      },
    ]);
    expect(preview(lib.dir, ['13'], fly).refusals).toEqual([
      { gate: 'preview', says: 'The record holds no pull request #13.' },
    ]);
  });

  it('refuses a preview whose fly.toml is not there', () => {
    const lib = app(CONFIG.replace('    org: acme\n', '    org: acme\n    config: apps/web/fly.toml\n'));
    expect(preview(lib.dir, ['12'], new FakeFly()).refusals).toEqual([
      {
        gate: 'fly',
        says: "apps/web/fly.toml isn't there, and Fly builds the `previews` target's apps from it: write it, or name another with `targets.previews.config`.",
      },
    ]);
  });

  it('refuses a preview whose custody lacks a secret, before reaching Fly', () => {
    const lib = app();
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12', '--yes'], fly, {
      FLY_API_TOKEN: fly.token,
      DATABASE_URL: 'postgres://preview',
    });
    expect(said.refusals).toEqual([
      { gate: 'custody', says: "staging holds no SIGNING_PEM, which the `previews` target's apps need." },
    ]);
    expect(fly.apps.size).toBe(0);
  });

  it('refuses a secret Marquee withholds, a job in a ring’s own environment, and a value Fly can’t take', () => {
    const lib = app(
      CONFIG.replace('[DATABASE_URL, SIGNING_PEM]', '[DATABASE_URL, SIGNING_PEM, github_token]'),
    );
    const fly = new FakeFly();
    expect(preview(lib.dir, ['12'], fly, { MARQUEE_ENVIRONMENT: 'Staging/web' }).refusals).toEqual([
      {
        gate: 'custody',
        says: "This job runs in the GitHub environment `Staging/web`, which holds the staging ring's Deployments, and GitHub's own Deployment of the job would mark them inactive: keep the previews' secrets in an environment of their own, such as `previews`.",
      },
      {
        gate: 'custody',
        says: "`targets.previews.secrets` names github_token, which Marquee keeps from every command it runs: a preview can't have it.",
      },
    ]);
    expect(preview(lib.dir, ['12', '--down'], fly).refusals).toEqual([]);
    const odd = app();
    const said = preview(odd.dir, ['12', '--yes'], fly, {
      FLY_API_TOKEN: fly.token,
      DATABASE_URL: 'postgres://"""preview',
      SIGNING_PEM: 'line one\r\nline two',
    });
    expect(said.refusals).toEqual([
      {
        gate: 'custody',
        says: `fly secrets import can't take DATABASE_URL, SIGNING_PEM as staging holds them: a value may hold neither """ nor a carriage return.`,
      },
    ]);
    expect(fly.apps.size).toBe(0);
  });

  it('hands Fly each value as given, and shows none of what Fly says when the import fails', () => {
    const lib = app();
    const fly = new FakeFly();
    const odd = { DATABASE_URL: 'ends in ""', SIGNING_PEM: '\nstarts on a line of its own' };
    const env = { FLY_API_TOKEN: fly.token, ...odd };
    expect(preview(lib.dir, ['12', '--yes'], fly, env).outcome).toBe('done');
    expect(fly.apps.get('acme-pr-12')!.secrets).toEqual(odd);
    fly.failImport = true;
    const said = cli(lib.dir, ['preview', '12', '--yes', '--record', 'file:record.json'], env, fly.runner());
    expect(said.code).toBe(1);
    expect(said.out).toContain(
      "fly secrets import failed: exit 1, and its output isn't shown, as it may hold a secret",
    );
    expect(said.out + said.err).not.toContain('ends in');
  });

  it('says what Fly answered when it fails, and records no preview', () => {
    const lib = app();
    const fly = new FakeFly();
    fly.failDeploy = true;
    const said = cli(
      lib.dir,
      ['preview', '12', '--yes', '--record', 'file:record.json'],
      { FLY_API_TOKEN: fly.token, ...SECRETS },
      fly.runner(),
    );
    expect(said.code).toBe(1);
    expect(said.out).toContain(
      'Step 3 failed: fly deploy --app failed: Error: smoke checks for 1 machine failed',
    );
    expect(deployments(lib.dir)).toEqual([]);
  });

  it('refuses a token Fly turns away, while it plans', () => {
    const lib = app();
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12'], fly, { FLY_API_TOKEN: 'another-token' });
    expect(said.refusals).toEqual([
      {
        gate: 'fly',
        says: "Fly didn't list the apps in acme: Error: no access token available. Please login with flyctl auth login. Check that FLY_API_TOKEN is an org token for acme.",
      },
    ]);
  });

  it('takes the preview down when the pull request closes, then has nothing left to do', () => {
    const lib = app(CONFIG, [pull(12, 'merged')]);
    const fly = new FakeFly();
    lib.write(
      'record.json',
      `${JSON.stringify({ v: 1, releases: [], deployments: [], pulls: [pull(12)] })}\n`,
    );
    const env = { FLY_API_TOKEN: fly.token, ...SECRETS };
    preview(lib.dir, ['12', '--yes'], fly, env);
    const down = preview(lib.dir, ['12', '--down', '--yes'], fly, { FLY_API_TOKEN: fly.token });
    expect(down.outcome).toBe('done');
    expect(down.steps.map((step) => step.run ?? step.does)).toEqual([
      'fly apps destroy acme-pr-12 --yes',
      "Mark the Deployment of #12's preview in staging/acme-pr-12 inactive, as the app is gone",
    ]);
    expect(fly.apps.has('acme-pr-12')).toBe(false);
    expect(deployments(lib.dir).map((each) => each.state)).toEqual(['inactive']);
    expect(preview(lib.dir, ['12', '--down', '--yes'], fly, { FLY_API_TOKEN: fly.token }).outcome).toBe(
      'nothing',
    );
  });

  it('plans the take-down without a token, as if the app were there', () => {
    const lib = app();
    const said = preview(lib.dir, ['12', '--down'], new FakeFly());
    expect(said.outcome).toBe('planned');
    expect(said.steps[0]).toMatchObject({ run: 'fly apps destroy acme-pr-12 --yes' });
    expect(said.steps[0]!.note).toContain('so it plans this one as there.');
  });
});

describe("previews' config", () => {
  const problem = (config: string): string => {
    const lib = app(config);
    const said = cli(lib.dir, ['preview', '12', '--record', 'file:record.json']);
    expect(said.code).toBe(2);
    return said.err;
  };

  it('needs {number} in the app, a fly target, one ring with previews, and a custody for secrets', () => {
    expect(problem(CONFIG.replace("'acme-pr-{number}'", 'acme-preview'))).toContain(
      "`targets.previews.app` is `acme-preview`, which isn't the form it needs.",
    );
    expect(
      problem(
        CONFIG.replace(
          'production: { after: staging }',
          'production: { after: staging, previews: previews }',
        ),
      ),
    ).toContain('`rings.production.previews` previews pull requests, and so does `rings.staging`');
    expect(problem(CONFIG.replace('    custody: staging\n', ''))).toContain(
      '`targets.previews.secrets` names secrets, and the target names no `custody` to take them from.',
    );
    expect(problem(CONFIG.replace('custody:\n  staging: { adapter: env }\n', ''))).toContain(
      "`targets.previews.custody` names `staging`, which `custody` doesn't hold.",
    );
  });

  it('refuses a ring whose previews name a target that is not fly', () => {
    const config = CONFIG.replace(
      'targets:\n',
      'targets:\n  feed: { adapter: electron-feed, store: dir, path: feed }\n',
    ).replace('staging: { previews: previews }', 'staging: { previews: [previews, feed] }');
    expect(problem(config)).toContain(
      '`rings.staging.previews` names `feed`, a `electron-feed` target; it needs `fly`.',
    );
  });

  it('says so when no ring previews', () => {
    const lib = app(CONFIG.replace('staging: { previews: previews }', 'staging: {}'));
    const said = cli(lib.dir, ['preview', '12', '--record', 'file:record.json']);
    expect(said.code).toBe(2);
    expect(said.err).toContain('No ring in marquee.yaml has `previews`');
  });
});
