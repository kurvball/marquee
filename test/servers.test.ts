import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { cli, EMPTY, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const RUN = (project: string) =>
  `{ adapter: cloud-run, project: ${project}, region: europe-west1, services: { api: acme-api, worker: acme-worker }, worker: worker, smoke: 'curl -fsS {url}livez', jobs: node jobs.mjs }`;

const CONFIG = `lines:
  release: release/{major}.{minor}
units:
  api: { kind: image, paths: [api], build: 'node image.mjs api {version}' }
  worker: { kind: image, paths: [worker], build: 'node image.mjs worker {version}' }
  db: { kind: migrations, dir: migrations }
targets:
  staging-run: ${RUN('acme-staging')}
  prod-run: ${RUN('acme-prod')}
  staging-db: { adapter: postgres, apply: 'node apply.mjs staging {names}' }
  prod-db: { adapter: postgres, apply: 'node apply.mjs prod {names}', environment: env/prod }
rings:
  staging: { servers: staging-run, database: staging-db }
  production:
    after: staging
    approvers: [acme-owner]
    hotfix: true
    servers: prod-run
    database: prod-db
    input: infra/prod.json
`;

const IMAGE = `console.log('Pushing the image…');
import { createHash } from 'node:crypto';
const [unit, version] = process.argv.slice(2);
const digest = createHash('sha256').update(unit + version).digest('hex');
console.log(JSON.stringify({ image: 'europe-docker.pkg.dev/acme/app/' + unit, digest: 'sha256:' + digest }));
`;

function app(): Repo {
  const made = repo({
    'package.json': `${JSON.stringify({ name: '@acme/app', version: '1.0.0', private: true }, null, 2)}\n`,
    'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n\n- First.\n',
    'marquee.yaml': CONFIG,
    'image.mjs': IMAGE,
    'api/index.ts': 'api\n',
    'worker/index.ts': 'worker\n',
    'migrations/0001_init.sql': 'create table a (id int, b int);\n',
    'infra/prod.json': '{ "replicas": 2 }\n',
    'env/prod/0001_grants.sql': 'grant select on a to reader;\n',
  });
  repos.push(made);
  made.write('record.json', EMPTY);
  made.write('.git/info/exclude', 'record.json\nrecord.json.assets/\n.marquee/\n');
  return made;
}

function bump(r: Repo, version: string, files: Record<string, string> = {}): void {
  const manifest = JSON.parse(readFileSync(join(r.dir, 'package.json'), 'utf8')) as Record<string, unknown>;
  r.commit(`Version Packages (main), ${version}`, {
    ...files,
    'package.json': `${JSON.stringify({ ...manifest, version }, null, 2)}\n`,
    'CHANGELOG.md': `# Changelog\n\n## ${version}\n\n- Next.\n`,
  });
}

type Said = {
  code: number;
  outcome: string;
  error?: string;
  facts: { input?: { path: string; commit: string } };
  refusals: { gate: string; says: string }[];
  steps: { does: string; run?: string; call?: string }[];
};

const run = (r: Repo, args: string[], env: Record<string, string> = {}): Said => {
  const said = cli(r.dir, [...args, '--json', '--record', 'file:record.json'], {
    GITHUB_REPOSITORY: 'acme/app',
    GITHUB_ACTOR: 'acme-owner',
    ...env,
  });
  const value = JSON.parse(said.out) as Omit<Said, 'code'>;
  expect(validatorFor('plan')(value), JSON.stringify(validatorFor('plan').errors?.[0])).toBe(true);
  return { code: said.code, ...value };
};

function deployed(r: Repo, environment: string, ref: string, payload: object): void {
  const file = join(r.dir, 'record.json');
  const record = JSON.parse(readFileSync(file, 'utf8')) as { deployments: object[] };
  record.deployments.push({
    id: String(record.deployments.length + 1),
    environment,
    ref,
    task: 'marquee:promote',
    payload: { release: ref, ...payload },
    createdAt: `2026-12-0${record.deployments.length + 1}T12:00:00Z`,
    creator: 'acme-owner',
    state: 'success',
  });
  writeFileSync(file, JSON.stringify(record));
}

const steps = (said: Said): string[] => said.steps.map((step) => step.does);

const text = (r: Repo, args: string[]): string =>
  cli(r.dir, [...args, '--record', 'file:record.json'], {
    GITHUB_REPOSITORY: 'acme/app',
    GITHUB_ACTOR: 'acme-owner',
  }).out;

describe('servers and databases, in plan mode', () => {
  it('releases each image once by digest, and plans a ring: expanding migrations, a candidate, traffic, then contracts', () => {
    const a = app();
    expect(run(a, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    const manifest = JSON.parse(
      readFileSync(join(a.dir, 'record.json.assets', 'v1.0.0', 'manifest.json'), 'utf8'),
    );
    expect(manifest.built.find((each: { unit: string }) => each.unit === 'api').images[0].name).toBe(
      'europe-docker.pkg.dev/acme/app/api',
    );
    deployed(a, 'staging', 'v1.0.0', { migrations: ['0001_init'], revisions: {} });
    bump(a, '1.1.0', {
      'migrations/0002_c.sql': 'alter table a add column c text;\n',
      'migrations/0003_drop_b.sql': '-- marquee: contract needs 1.0.0\nalter table a drop column b;\n',
    });
    expect(run(a, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    const planned = run(a, ['promote', 'v1.1.0', 'staging']);
    expect(planned.refusals).toEqual([]);
    expect(steps(planned)).toEqual([
      "Apply 1 expanding migration to staging's database, before its servers move",
      'Read the revisions each service serves now, so staging can be rolled back to them',
      "Deploy acme-api from api's image (built at v1.0.0) as a revision with no traffic, tagged candidate",
      "Deploy acme-worker from worker's image (built at v1.0.0) as a revision with no traffic",
      "Smoke the candidate at https://candidate---<acme-api's run.app host>/",
      'Check the jobs before traffic moves',
      'Take the candidate tag off acme-api',
      "Move all of acme-worker's traffic to acme-worker-v1-1-0, the worker first",
      "Move all of acme-api's traffic to acme-api-v1-1-0",
      "Apply 1 contracting migration to staging's database, once its servers moved",
      'Record v1.1.0 in staging',
    ]);
    expect(planned.steps[0]!.run).toBe('node apply.mjs staging 0002_c');
    expect(planned.steps[2]!.call).toMatch(
      /^gcloud run deploy acme-api --image=europe-docker\.pkg\.dev\/acme\/app\/api@sha256:[0-9a-f]{64} --no-traffic --revision-suffix=v1-1-0 --tag=candidate --project=acme-staging --region=europe-west1$/,
    );
    const yes = run(a, ['promote', 'v1.1.0', 'staging', '--yes']);
    expect(yes).toMatchObject({ code: 1, outcome: 'refused' });
    expect(yes.refusals).toEqual([
      {
        gate: 'plan-mode',
        says: 'This plan moves database and servers, which Marquee only plans in this version: run it without --yes to read the plan, and carry it out by hand.',
      },
    ]);
  });

  it("deploys production with main's newest input, and a line's release with the input production runs with", () => {
    const a = app();
    run(a, ['release', '--yes']);
    const input = a.git('log', '-1', '--format=%H', '--', 'infra/prod.json');
    deployed(a, 'staging', 'v1.0.0', { migrations: ['0001_init'] });
    const planned = run(a, ['promote', 'v1.0.0', 'production']);
    expect(planned.facts.input).toEqual({ path: 'infra/prod.json', commit: input });
    expect(text(a, ['promote', 'v1.0.0', 'production'])).toContain(
      `Its input: infra/prod.json at ${input.slice(0, 12)}, the newest on main.`,
    );
    expect(planned.steps.find((step) => step.does.startsWith('Deploy acme-api'))!.call).toContain(
      `--revision-suffix=v1-0-0-${input.slice(0, 7)}`,
    );
    expect(steps(planned)).toContain(
      "Apply 1 of production's own environment migration from env/prod, after the application's",
    );
    deployed(a, 'production', 'v1.0.0', {
      migrations: ['0001_init'],
      input: { path: 'infra/prod.json', commit: input },
      revisions: { 'acme-worker': 'acme-worker-v1-0-0', 'acme-api': 'acme-api-v1-0-0' },
      environment: ['0001_grants'],
    });
    a.git('branch', 'release/1.0');
    a.commit('A new secret pin', { 'infra/prod.json': '{ "replicas": 2, "pin": 7 }\n' });
    const pin = a.git('rev-parse', 'HEAD');
    const settings = run(a, ['promote', 'v1.0.0', 'production']);
    expect(settings.facts.input!.commit).toBe(pin);
    expect(settings.steps.find((step) => step.does.startsWith('Deploy acme-api'))!.call).toContain(
      `--revision-suffix=v1-0-0-${pin.slice(0, 7)}`,
    );
    expect(text(a, ['promote', 'v1.0.0', 'production', '--input-commit', input])).toContain(
      'v1.0.0 already runs in production.',
    );
    a.git('switch', '-q', 'release/1.0');
    bump(a, '1.0.1', { 'api/index.ts': 'api, fixed\n' });
    run(a, ['release', '--yes']);
    const fix = run(a, ['promote', 'v1.0.1', 'production']);
    expect(fix.facts.input).toEqual({ path: 'infra/prod.json', commit: input });
    expect(text(a, ['promote', 'v1.0.1', 'production'])).toContain(
      `Its input: infra/prod.json at ${input.slice(0, 12)}, the one v1.0.0's Deployment recorded.`,
    );
    expect(steps(fix)).not.toContain(
      "Apply 1 of production's own environment migration from env/prod, after the application's",
    );
    expect(run(a, ['promote', 'v1.0.1', 'production', '--input-commit', 'main']).facts.input!.commit).toBe(
      pin,
    );
  });

  it('rolls servers back to the revisions the older release recorded, the worker first, and leaves the data', () => {
    const a = app();
    run(a, ['release', '--yes']);
    bump(a, '1.1.0', { 'api/index.ts': 'api 2\n' });
    run(a, ['release', '--yes']);
    deployed(a, 'production', 'v1.0.0', {
      migrations: ['0001_init'],
      revisions: { 'acme-worker': 'acme-worker-v1-0-0', 'acme-api': 'acme-api-v1-0-0' },
    });
    deployed(a, 'production', 'v1.1.0', {
      migrations: ['0001_init'],
      revisions: { 'acme-worker': 'acme-worker-v1-1-0', 'acme-api': 'acme-api-v1-1-0' },
    });
    const back = run(a, ['rollback', 'production']);
    expect(back.refusals).toEqual([]);
    expect(text(a, ['rollback', 'production'])).toContain(
      "production's database stays as it is: data never goes back, and every migration since v1.0.0 only expanded.",
    );
    expect(back.steps.map((step) => step.call)).toEqual([
      'gcloud run services update-traffic acme-worker --to-revisions=acme-worker-v1-0-0=100 --project=acme-prod --region=europe-west1',
      'gcloud run services update-traffic acme-api --to-revisions=acme-api-v1-0-0=100 --project=acme-prod --region=europe-west1',
      expect.stringContaining('a rollback Deployment of v1.0.0 to production') as unknown as string,
    ]);
  });

  it('plans a Tauri feed and Secret Manager signing, and refuses to act on either', () => {
    const made = repo({
      'package.json': `${JSON.stringify({ name: '@acme/desk', version: '1.0.0', private: true }, null, 2)}\n`,
      'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n\n- First.\n',
      'marquee.yaml': `units:
  desktop:
    kind: tauri
    identities: [prod]
    targets: [macos-arm64, windows-x64]
    build: node build.mjs {identity} {target}
    out: out/{identity}/{target}
    sign: { run: 'node sign.mjs {out}', custody: keys, needs: [TAURI_SIGNING_PRIVATE_KEY] }
targets:
  feed: { adapter: tauri-feed, store: bucket, path: 'gs://acme-updates/prod' }
rings:
  production: { desktop: { unit: desktop, identity: prod, channels: [stable], feed: feed } }
custody:
  keys: { adapter: secret-manager, project: acme-release }
`,
    });
    repos.push(made);
    made.write('record.json', EMPTY);
    const released = run(made, ['release']);
    expect(released.refusals).toEqual([]);
    expect(text(made, ['release'])).toContain(
      "Reads TAURI_SIGNING_PRIVATE_KEY from Secret Manager in acme-release, with the job's own identity.",
    );
    made.git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
    const manifest = JSON.stringify({
      release: 'v1.0.0',
      version: '1.0.0',
      built: [{ unit: 'desktop', kind: 'tauri', artifacts: [] }],
      kept: [],
      migrations: [],
      desktopMinimum: null,
    });
    made.write('record.json.assets/v1.0.0/manifest.json', manifest);
    made.write(
      'record.json',
      JSON.stringify({
        v: 1,
        releases: [
          {
            tag: 'v1.0.0',
            draft: true,
            prerelease: false,
            createdAt: '2026-12-04T00:00:00Z',
            publishedAt: null,
            assets: [{ name: 'manifest.json', size: manifest.length }],
          },
        ],
        deployments: [],
      }),
    );
    const promoted = run(made, ['promote', 'v1.0.0', 'production']);
    expect(promoted.steps.map((step) => step.call).slice(0, 2)).toEqual([
      'gs://acme-updates/prod/stable/latest.json: platforms.darwin-aarch64 → 1.0.0, signed with the updater key',
      'gs://acme-updates/prod/stable/latest.json: platforms.windows-x86_64 → 1.0.0, signed with the updater key',
    ]);
    const yes = run(made, ['promote', 'v1.0.0', 'production', '--yes']);
    expect(yes).toMatchObject({ code: 1, outcome: 'refused' });
    expect(yes.refusals.map((each) => each.gate)).toEqual(['plan-mode']);
    const record = JSON.parse(readFileSync(join(made.dir, 'record.json'), 'utf8')) as Record<string, unknown>;
    const promotion = (id: string, ref: string, at: string, state: string) => ({
      id,
      environment: 'production',
      ref,
      task: 'marquee:promote',
      payload: { release: ref, line: 'main' },
      createdAt: at,
      creator: 'acme-owner',
      state,
    });
    made.write(
      'record.json',
      JSON.stringify({
        ...record,
        deployments: [
          promotion('1', 'v0.9.0', '2026-12-01T00:00:00Z', 'inactive'),
          promotion('2', 'v1.0.0', '2026-12-04T00:00:00Z', 'success'),
        ],
      }),
    );
    const back = run(made, ['rollback', 'production']);
    expect(back.steps.map((step) => step.does)).toContain(
      'Pause stable in the Tauri feed: nobody new updates to 1.0.0, and the fix ships forward',
    );
    const backYes = run(made, ['rollback', 'production', '--yes']);
    expect(backYes).toMatchObject({ code: 1, outcome: 'refused' });
    expect(backYes.refusals.map((each) => each.gate)).toEqual(['plan-mode']);
  });

  it('re-deploys a new input after the ring before moved on, and plans a first migration after an empty record', () => {
    const a = app();
    run(a, ['release', '--yes']);
    deployed(a, 'staging', 'v0.8.0', { migrations: [] });
    expect(steps(run(a, ['promote', 'v1.0.0', 'staging']))).not.toContain(
      "Apply 1 expanding migration to staging's database, before its servers move",
    );
    deployed(a, 'staging', 'v0.9.0', { migrations: [], migrationsUnit: true });
    expect(steps(run(a, ['promote', 'v1.0.0', 'staging']))).toContain(
      "Apply 1 expanding migration to staging's database, before its servers move",
    );
    const input = a.git('log', '-1', '--format=%H', '--', 'infra/prod.json');
    deployed(a, 'production', 'v1.0.0', {
      migrations: ['0001_init'],
      input: { path: 'infra/prod.json', commit: input },
      revisions: { 'acme-worker': 'acme-worker-v1-0-0', 'acme-api': 'acme-api-v1-0-0' },
      environment: ['0001_grants'],
    });
    bump(a, '1.1.0', { 'api/index.ts': 'api 2\n' });
    run(a, ['release', '--yes']);
    deployed(a, 'staging', 'v1.1.0', { migrations: ['0001_init'] });
    a.commit('A new pin', { 'infra/prod.json': '{ "replicas": 3 }\n' });
    const again = run(a, ['promote', 'v1.0.0', 'production']);
    expect(again.refusals).toEqual([]);
    expect(again.steps.find((step) => step.does.startsWith('Deploy acme-api'))!.call).toContain(
      `--revision-suffix=v1-0-0-${a.git('rev-parse', 'HEAD').slice(0, 7)}`,
    );
    expect(
      run(a, ['promote', 'v1.0.0', 'production', '--input-commit', input]).steps.map((step) => step.does),
    ).toEqual([]);
    expect(run(a, ['promote', 'v1.0.0', 'staging', '--input-commit', input]).refusals).toContainEqual({
      gate: 'input',
      says: 'staging names no input, so --input-commit has nothing to pick.',
    });
    const empty = a.git('commit-tree', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-m', 'Nothing');
    expect(run(a, ['promote', 'v1.0.0', 'production', '--input-commit', empty]).refusals).toContainEqual({
      gate: 'input',
      says: `${empty.slice(0, 12)} holds no infra/prod.json.`,
    });
  });

  it('refuses a rollback with a service it recorded no revision of, and a revision name Cloud Run would refuse', () => {
    const a = app();
    run(a, ['release', '--yes']);
    bump(a, '1.1.0', { 'api/index.ts': 'api 2\n' });
    run(a, ['release', '--yes']);
    deployed(a, 'production', 'v1.0.0', {
      migrations: ['0001_init'],
      revisions: { 'acme-worker': 'acme-worker-v1-0-0' },
    });
    deployed(a, 'production', 'v1.1.0', { migrations: ['0001_init'], revisions: {} });
    expect(run(a, ['rollback', 'production']).refusals).toEqual([
      {
        gate: 'servers',
        says: "v1.0.0's Deployment in production recorded no revision of acme-api, so its traffic has nowhere to go back to.",
      },
    ]);
    a.commit('A long name', {
      'marquee.yaml': CONFIG.replace('acme-api, worker', `${'a'.repeat(60)}, worker`),
    });
    expect(run(a, ['promote', 'v1.1.0', 'staging']).refusals).toContainEqual({
      gate: 'servers',
      says: `${'a'.repeat(60)}-v1-1-0 isn't a revision name Cloud Run takes: it starts with a letter and holds at most 63 characters.`,
    });
  });

  it('rolls a bad input back while keeping the release', () => {
    const a = app();
    run(a, ['release', '--yes']);
    const first = a.git('log', '-1', '--format=%H', '--', 'infra/prod.json');
    const revisions = (suffix: string) => ({
      'acme-worker': `acme-worker-${suffix}`,
      'acme-api': `acme-api-${suffix}`,
    });
    deployed(a, 'production', 'v1.0.0', {
      input: { path: 'infra/prod.json', commit: first },
      revisions: revisions('v1-0-0-a'),
    });
    deployed(a, 'production', 'v1.0.0', {
      input: { path: 'infra/prod.json', commit: 'f'.repeat(40) },
      revisions: revisions('v1-0-0-b'),
    });
    const back = run(a, ['rollback', 'production']);
    expect(back.refusals).toEqual([]);
    expect(back.steps[0]!.call).toContain('--to-revisions=acme-worker-v1-0-0-a=100');
    expect(text(a, ['rollback', 'production'])).toContain(
      `It keeps v1.0.0, and goes back to the input it ran with before, at ${first.slice(0, 12)}.`,
    );
  });
});
