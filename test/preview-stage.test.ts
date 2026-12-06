import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeFly } from './fly.ts';
import { cli, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const CONFIG = [
  'repository: acme/app',
  'targets:',
  "  previews: { adapter: fly, org: acme, app: 'acme-pr-{number}', answers: acme-answers }",
  "  stage: { adapter: fly, org: acme, app: 'acme-stage-{number}', folder: stage, answers: acme-answers }",
  'rings:',
  '  staging: { previews: [previews, stage] }',
  '  production: { after: staging }',
  '',
].join('\n');

function app(config = CONFIG): Repo {
  const made = repo({
    'package.json': '{ "name": "acme-app", "version": "1.0.0" }\n',
    'fly.toml': "primary_region = 'yyz'\n",
    'marquee.yaml': config,
    'stage/index.html': '<html><body><h1>Stage</h1></body></html>\n',
    'stage/data/index.json': '{"scenarios":[]}\n',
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
  readonly steps: { does: string; run?: string; note?: string; skipped?: boolean }[];
}

function preview(dir: string, args: string[], fly: FakeFly, env: Record<string, string> = {}): Planned {
  const said = cli(dir, ['preview', ...args, '--json', '--record', 'file:record.json'], env, fly.runner());
  return { code: said.code, ...(JSON.parse(said.out) as Omit<Planned, 'code'>) };
}

const ENV = (fly: FakeFly) => ({ FLY_API_TOKEN: fly.token, MARQUEE_ANSWERS_TOKEN: 'answers-token' });
const deployments = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, 'record.json'), 'utf8')) as { deployments: Record<string, unknown>[] })
    .deployments;

describe("a folder's preview on Fly, such as Rehearse's stage", () => {
  it('plans the folder beside the app, served by Marquee with the answers bar, and no secrets', () => {
    const lib = app();
    const head = lib.git('rev-parse', 'HEAD');
    const said = preview(lib.dir, ['12'], new FakeFly());
    expect(said.outcome).toBe('planned');
    const stage = said.steps.filter((step) => (step.run ?? step.does).includes('acme-stage-12'));
    expect(stage.map((step) => step.run ?? step.does)).toEqual([
      'fly apps create acme-stage-12 --org acme',
      `fly deploy .marquee/site/acme-stage-12 --app acme-stage-12 --remote-only --ha=false --image-label pr-12-${head.slice(0, 12)} --env MARQUEE_PULL_REQUEST=12 --env MARQUEE_COMMIT=${head} --env MARQUEE_ANSWERS=https://acme-answers.fly.dev/answers.js`,
      `Record https://acme-stage-12.fly.dev/ as #12's preview, a Deployment of ${head.slice(0, 12)} in staging/acme-stage-12`,
    ]);
    expect(stage[1]).toMatchObject({
      does: "Deploy stage to acme-stage-12 as #12's preview, served by Marquee's static server with the answers bar",
      note: 'Marquee writes .marquee/site/acme-stage-12/ first: the folder, its Dockerfile, fly.toml and server.',
    });
  });

  it('writes the folder, the server and its Fly config, deploys them, and records the preview', () => {
    const lib = app();
    symlinkSync('/etc/hostname', join(lib.dir, 'stage', 'host'));
    writeFileSync(join(lib.dir, 'stage', '.env'), 'TOKEN=hidden\n');
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    expect(said.outcome).toBe('done');
    expect(fly.apps.get('acme-stage-12')!.deploys).toHaveLength(1);
    expect(fly.apps.get('acme-stage-12')!.secrets).toEqual({});
    const site = join(lib.dir, '.marquee', 'site', 'acme-stage-12');
    expect(readFileSync(join(site, 'site', 'index.html'), 'utf8')).toContain('<h1>Stage</h1>');
    expect(readFileSync(join(site, 'site', 'data', 'index.json'), 'utf8')).toBe('{"scenarios":[]}\n');
    expect([existsSync(join(site, 'site', 'host')), existsSync(join(site, 'site', '.env'))]).toEqual([
      false,
      false,
    ]);
    expect(readFileSync(join(site, 'static.mts'), 'utf8')).toBe(
      readFileSync(join(import.meta.dirname, '..', 'src', 'relay', 'static.ts'), 'utf8'),
    );
    const docker = readFileSync(join(site, 'Dockerfile'), 'utf8');
    expect(docker).toContain('COPY --chown=node:node site /srv/site');
    expect(docker).toContain('CMD ["node", "/srv/static.mts"]');
    const toml = readFileSync(join(site, 'fly.toml'), 'utf8');
    expect(toml).toContain("app = 'acme-stage-12'");
    expect(toml).toContain("path = '/'");
    expect(readFileSync(join(lib.dir, '.marquee', 'answers', 'acme-answers', 'fly.toml'), 'utf8')).toContain(
      `MARQUEE_PREVIEWS = '[{"app":"acme-pr-{number}","environment":"staging/acme-pr-{number}"},{"app":"acme-stage-{number}","environment":"staging/acme-stage-{number}"}]'`,
    );
    expect(deployments(lib.dir).map((each) => [each.environment, each.url])).toEqual([
      ['staging/acme-pr-12', 'https://acme-pr-12.fly.dev/'],
      ['staging/acme-stage-12', 'https://acme-stage-12.fly.dev/'],
    ]);
  });

  it('takes the folder down with the app once the pull request closes', () => {
    const lib = app();
    const fly = new FakeFly();
    preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    const down = preview(lib.dir, ['12', '--down', '--yes'], fly, { FLY_API_TOKEN: fly.token });
    expect(down.outcome).toBe('done');
    expect([fly.apps.has('acme-pr-12'), fly.apps.has('acme-stage-12')]).toEqual([false, false]);
    expect(deployments(lib.dir).map((each) => each.state)).toEqual(['inactive', 'inactive']);
  });

  it('skips a folder that is not there, and still brings the app up', () => {
    const lib = app(CONFIG.replace('folder: stage', 'folder: rehearse-stage'));
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    expect(said.outcome).toBe('done');
    expect(said.steps.find((step) => step.does.includes('acme-stage-12'))).toMatchObject({
      does: "Bring acme-stage-12 up as #12's preview of rehearse-stage",
      skipped: true,
    });
    expect([fly.apps.has('acme-pr-12'), fly.apps.has('acme-stage-12')]).toEqual([true, false]);
  });

  it('refuses a folder with no page to open on, or one that holds .marquee, and plans the way down anyway', () => {
    const bare = app(CONFIG.replace('folder: stage', 'folder: stage/data'));
    expect(preview(bare.dir, ['12'], new FakeFly()).refusals).toEqual([
      {
        gate: 'fly',
        says: "stage/data holds no index.html, the page each of the `stage` target's previews opens on.",
      },
    ]);
    expect(preview(bare.dir, ['12', '--down'], new FakeFly()).refusals).toEqual([]);
    const whole = app(CONFIG.replace('folder: stage', "folder: '.'"));
    expect(preview(whole.dir, ['12'], new FakeFly()).refusals).toEqual([
      {
        gate: 'fly',
        says: '`targets.stage.folder` is ., which holds .marquee/, where Marquee writes the copy it deploys: name a folder inside it.',
      },
    ]);
  });

  it('deploys a folder that is a symbolic link, and plans no bar without answers', () => {
    const lib = app(CONFIG.replace('folder: stage, answers: acme-answers', 'folder: linked'));
    symlinkSync(join(lib.dir, 'stage'), join(lib.dir, 'linked'));
    const fly = new FakeFly();
    const said = preview(lib.dir, ['12', '--yes'], fly, ENV(fly));
    expect(said.outcome).toBe('done');
    const deploy = said.steps.find((step) => step.run?.startsWith('fly deploy .marquee/site/acme-stage-12'))!;
    expect(deploy.does).toBe(
      "Deploy linked to acme-stage-12 as #12's preview, served by Marquee's static server",
    );
    expect(deploy.run).not.toContain('MARQUEE_ANSWERS');
    expect(
      readFileSync(join(lib.dir, '.marquee', 'site', 'acme-stage-12', 'site', 'index.html'), 'utf8'),
    ).toContain('<h1>Stage</h1>');
  });

  it('takes no config or secrets beside a folder', () => {
    const lib = app(CONFIG.replace('folder: stage,', 'folder: stage, config: fly.toml, secrets: [TOKEN],'));
    const said = cli(lib.dir, ['preview', '12', '--record', 'file:record.json']);
    expect(said.code).toBe(2);
    expect(said.err).toContain(
      "`targets.stage.folder` serves a folder of plain files with Marquee's own server, which takes no `config` or `secrets`: drop them, or the folder.",
    );
  });
});
