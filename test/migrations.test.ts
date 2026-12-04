import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classify } from '../src/pieces/migrations.ts';
import { cli, EMPTY, repo, type Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const RINGS = 'rings:\n  staging: {}\n  production: { after: staging }\n';

function project(units: string, files: Record<string, string> = {}): Repo {
  const made = repo({
    'package.json': `${JSON.stringify({ name: '@acme/app', version: '1.0.0', private: true }, null, 2)}\n`,
    'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n\n- First.\n',
    'marquee.yaml': `units:\n${units}\n${RINGS}`,
    ...files,
  });
  repos.push(made);
  made.write('record.json', EMPTY);
  made.write('.git/info/exclude', 'record.json\nrecord.json.assets/\n.marquee/\nran.txt\n');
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

const run = (r: Repo, args: string[]) => {
  const said = cli(r.dir, [...args, '--json', '--record', 'file:record.json'], {
    GITHUB_REPOSITORY: 'acme/app',
  });
  return {
    code: said.code,
    ...(JSON.parse(said.out) as {
      outcome: string;
      error?: string;
      refusals: { gate: string; says: string }[];
    }),
  };
};

describe('reading a migration', () => {
  it('tells what only adds from what takes away, and says why when it cannot tell', () => {
    expect(classify('create table a (id int);\ncreate index a_id on a (id);').kind).toBe('expand');
    expect(classify('alter table a add column b text;').kind).toBe('expand');
    expect(classify('alter table a drop column b;')).toEqual({
      kind: 'contract',
      why: 'it runs `alter table a drop column b`',
    });
    expect(classify('alter table a rename column b to c;').kind).toBe('contract');
    expect(classify('alter table a add column b int not null;')).toEqual({
      kind: 'unknown',
      why: 'it adds a NOT NULL column with no default: `alter table a add column b int not null`',
    });
    expect(classify('do $$ begin perform 1; end $$;').kind).toBe('unknown');
    expect(classify('-- only a comment\n').kind).toBe('expand');
    expect(classify('alter table a add constraint a_b check (b > 0);').kind).toBe('unknown');
    expect(classify('alter table a drop constraint a_b;').kind).toBe('unknown');
    expect(classify('create table if not exists a (b int);\nalter table a drop column b;').kind).toBe(
      'contract',
    );
    expect(classify('alter table a alter column b drop not null;').kind).toBe('expand');
    expect(classify('set local role owner;\nreset role;').kind).toBe('expand');
    expect(
      classify(
        'create table t (id int);\nalter table t enable row level security;\ncreate policy p on t for all to r using (true);\nrevoke all on t from public;',
      ).kind,
    ).toBe('expand');
    expect(classify('create policy p on a for all to r using (true);').kind).toBe('unknown');
    expect(classify('create unique index a_b on a (b);').kind).toBe('unknown');
    expect(classify('create table t (b int);\ncreate unique index t_b on t (b);').kind).toBe('expand');
    expect(classify('create trigger t after insert on a for each row execute function f();').kind).toBe(
      'unknown',
    );
    expect(classify('alter table a enable row level security;').kind).toBe('unknown');
  });
});

describe('the migrations gate', () => {
  const UNIT = '  db: { kind: migrations, dir: migrations }';

  it('refuses to release a migration it cannot read until its kind is declared', () => {
    const r = project(UNIT, { 'migrations/0001_init.sql': 'create table a (id int);\n' });
    expect(run(r, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    bump(r, '1.1.0', { 'migrations/0002_b.sql': 'alter table a add column b int not null;\n' });
    expect(run(r, ['release']).refusals).toEqual([
      {
        gate: 'migrations',
        says: '0002_b is new, isn\'t declared expand or contract, and it adds a NOT NULL column with no default: `alter table a add column b int not null`: declare its kind in marquee.yaml or a "-- marquee:" header.',
      },
    ]);
    r.commit('Declare it', {
      'migrations/0002_b.sql': '-- marquee: expand\nalter table a add column b int not null;\n',
    });
    expect(run(r, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
  });

  it('takes the migrations already there as the baseline when a project adds the unit', () => {
    const r = project('  notes: { kind: files, out: notes }', {
      'notes/a.txt': 'a\n',
      'migrations/0001_init.sql': 'create table a (id int, b int);\n',
      'migrations/0002_legacy.sql': 'do $$ begin perform 1; end $$;\n',
    });
    expect(run(r, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    bump(r, '1.1.0', { 'marquee.yaml': `units:\n${UNIT}\n${RINGS}` });
    expect(run(r, ['release'])).toMatchObject({ refusals: [] });
  });

  it('promotes a contract only past every release older than it needs, and refuses to roll back over it', () => {
    const r = project(UNIT, { 'migrations/0001_init.sql': 'create table a (id int, b int);\n' });
    run(r, ['release', '--yes']);
    run(r, ['promote', 'v1.0.0', 'staging', '--yes']);
    run(r, ['promote', 'v1.0.0', 'production', '--yes']);
    bump(r, '1.1.0', {
      'migrations/0002_drop_b.sql': '-- marquee: contract\nalter table a drop column b;\n',
    });
    run(r, ['release', '--yes']);
    expect(run(r, ['promote', 'v1.1.0', 'staging']).refusals).toEqual([
      {
        gate: 'migrations',
        says: '0002_drop_b contracts, and says no oldest release it is safe with: give it `needs`.',
      },
    ]);
    bump(r, '1.2.0', {
      'migrations/0002_drop_b.sql': '-- marquee: contract needs 1.1.0\nalter table a drop column b;\n',
    });
    run(r, ['release', '--yes']);
    expect(run(r, ['promote', 'v1.2.0', 'staging']).refusals).toContainEqual({
      gate: 'migrations',
      says: '0002_drop_b contracts, and production still runs v1.0.0, older than 1.1.0, which it needs.',
    });
    bump(r, '1.3.0', {
      'migrations/0002_drop_b.sql': '-- marquee: contract needs 1.0.0\nalter table a drop column b;\n',
    });
    run(r, ['release', '--yes']);
    expect(run(r, ['promote', 'v1.3.0', 'staging', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    expect(run(r, ['rollback', 'staging']).refusals).toEqual([
      {
        gate: 'migrations',
        says: "v1.3.0 applied 0002_drop_b, which contracts, so v1.0.0 may not run on today's schema: ship a fix forward instead.",
      },
    ]);
  });
});

describe('the local store check', () => {
  const UNIT =
    "  events: { kind: store, sample: samples/events.db, check: 'node check.mjs {previous} {current}' }";
  const CHECK = (code: number) =>
    `import { appendFileSync, readFileSync } from 'node:fs';\nappendFileSync('ran.txt', process.argv.slice(2).map((f) => readFileSync(f, 'utf8').trim()).join(' | ') + '\\n');\nprocess.exit(${code});\n`;

  it("opens the release before's sample with this build and this one's with the release before's", () => {
    const r = project(UNIT, { 'samples/events.db': 'events v1\n', 'check.mjs': CHECK(0) });
    expect(run(r, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    bump(r, '1.1.0', { 'samples/events.db': 'events v2\n' });
    expect(run(r, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    expect(readFileSync(join(r.dir, 'ran.txt'), 'utf8')).toBe('events v1 | events v2\n');
    bump(r, '1.2.0', { 'samples/events.db': 'events v3\n', 'check.mjs': CHECK(1) });
    const failed = run(r, ['release', '--yes']);
    expect(failed).toMatchObject({ code: 1, outcome: 'failed' });
    expect(failed.error).toContain("events doesn't open both ways");
  });
});

describe('a rollback, in the record', () => {
  it('keeps the migrations the ring applied: data never goes back, so neither does what it records', () => {
    const r = project('  db: { kind: migrations, dir: migrations }', {
      'migrations/0001_init.sql': 'create table a (id int);\n',
    });
    run(r, ['release', '--yes']);
    run(r, ['promote', 'v1.0.0', 'staging', '--yes']);
    bump(r, '1.1.0', { 'migrations/0002_b.sql': 'alter table a add column b text;\n' });
    run(r, ['release', '--yes']);
    run(r, ['promote', 'v1.1.0', 'staging', '--yes']);
    expect(run(r, ['rollback', 'staging', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    const record = JSON.parse(readFileSync(join(r.dir, 'record.json'), 'utf8')) as {
      deployments: { ref: string; task: string; payload: { migrations: string[] } }[];
    };
    expect(record.deployments.find((each) => each.task === 'marquee:rollback')!.payload).toMatchObject({
      release: 'v1.0.0',
      from: 'v1.1.0',
      migrations: ['0001_init', '0002_b'],
    });
  });
});
