import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bump, feed, fixture as desktopFixture, run } from './fixture.ts';
import type { Repo } from './helpers.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const fixture = (): Repo => desktopFixture(repos);

describe('desktop channels on the fixture app', () => {
  it('builds once per identity and target, signs with the custody, and keeps every file on the Release', () => {
    const app = fixture();
    expect(run(app, ['release', '--yes'])).toMatchObject({ code: 0, outcome: 'done' });
    const assets = (
      JSON.parse(readFileSync(join(app.dir, 'record.json'), 'utf8')) as {
        releases: { assets: { name: string }[] }[];
      }
    ).releases[0]!.assets.map((each) => each.name);
    expect(assets).toEqual(
      expect.arrayContaining([
        'app-prod-linux-x64-Fixture-1.0.0-x86_64.AppImage',
        'app-prod-linux-x64-Fixture-1.0.0-x86_64.AppImage.sig',
        'app-prod-linux-x64-latest-linux.yml',
        'app-prod-linux-arm64-latest-linux-arm64.yml',
        'app-prod-macos-arm64-latest-mac.yml',
        'manifest.json',
        'SHA256SUMS',
      ]),
    );
  });

  it('refuses to sign when the custody lacks a secret, or the job runs outside its environment', () => {
    const app = fixture();
    const said = run(app, ['release', '--yes'], { MARQUEE_SECRETS: '{}' });
    expect(said).toMatchObject({ code: 1, outcome: 'refused' });
    expect(said.refusals).toContainEqual({
      gate: 'custody',
      says: 'release holds no FIXTURE_SIGNING_KEY, which signing app on linux-x64 needs.',
    });
    expect(run(app, ['release'], { GITHUB_ACTIONS: 'true' }).refusals).toEqual([
      {
        gate: 'custody',
        says: 'Signing app takes its secrets from the `release` environment, and this job runs in none: give the job `environment: release` and MARQUEE_ENVIRONMENT.',
      },
    ]);
    expect(
      run(app, ['release'], { GITHUB_ACTIONS: 'true', MARQUEE_ENVIRONMENT: 'release' }).refusals,
    ).toEqual([]);
  });

  it('releases the files each runner built at this commit, and refuses files built at another', () => {
    const app = fixture();
    const built = run(app, ['build', 'app', '--identity', 'prod', '--target', 'linux-arm64', '--yes']);
    expect(built).toMatchObject({ code: 0, outcome: 'done' });
    app.write('out/prod/linux-arm64/Fixture-1.0.0-arm64.AppImage', 'not what the runner built\n');
    const planned = run(app, ['release']);
    expect(planned.steps.map((step) => step.does)).not.toContain(
      'Build app for prod on linux-arm64, once, at v1.0.0',
    );
    app.commit('A later commit');
    expect(run(app, ['release']).refusals).toContainEqual({
      gate: 'build',
      says: expect.stringMatching(
        /^app's prod linux-arm64 files were built at [0-9a-f]{12}, not at [0-9a-f]{12}: build them again here\.$/,
      ),
    });
  });

  it("refuses to roll a ring back to a release whose servers wouldn't accept the desktop its channels offer", () => {
    const app = fixture();
    app.commit('The servers take 1.0.0 and later', {
      'marquee.yaml': `${readFileSync(join(app.dir, 'marquee.yaml'), 'utf8')}desktop-minimum: 1.0.0\n`,
    });
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
    bump(app, '1.1.0', 'A feature.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
    expect(run(app, ['rollback', 'beta']).refusals).toContainEqual({
      gate: 'range',
      says: "beta offers app 1.1.0 on linux-x64, which v1.0.0's servers don't accept: they take 1.0.0 up to 1.0.0. Ship a fix forward instead.",
    });
  });

  it('moves the same bytes from beta to stable, keeps beta no lower than stable, rolls out, and pauses on rollback', () => {
    const app = fixture();
    run(app, ['release', '--yes']);
    expect(run(app, ['promote', 'v1.0.0', 'beta', '--yes'])).toMatchObject({ outcome: 'done' });
    expect(feed(app, 'beta-linux.yml').version).toBe('1.0.0');
    expect(run(app, ['promote', 'v1.0.0', 'stable'], { GITHUB_ACTOR: 'someone' }).refusals).toEqual([
      { gate: 'approval', says: "@someone isn't one of stable's approvers (@acme-owner)." },
    ]);
    expect(run(app, ['promote', 'v1.0.0', 'stable', '--yes'], { GITHUB_ACTOR: 'acme-owner' })).toMatchObject({
      outcome: 'done',
    });
    expect(feed(app, 'latest-linux.yml').sha512).toBe(feed(app, 'beta-linux.yml').sha512);
    expect(readFileSync(join(app.dir, 'feed', 'Fixture-1.0.0-x86_64.AppImage'), 'utf8')).toContain(
      'Fixture 1.0.0 for prod on linux-x64',
    );
    bump(app, '1.1.0', 'A new feature.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
    expect([feed(app, 'beta-linux.yml').version, feed(app, 'latest-linux.yml').version]).toEqual([
      '1.1.0',
      '1.0.0',
    ]);
    expect(
      run(app, ['promote', 'v1.1.0', 'stable', '--rollout', '20', '--yes'], { GITHUB_ACTOR: 'acme-owner' }),
    ).toMatchObject({ outcome: 'done' });
    expect(feed(app, 'latest-mac.yml')).toMatchObject({ version: '1.1.0', stagingPercentage: 20 });
    const back = run(app, ['rollback', 'stable', '--yes'], { GITHUB_ACTOR: 'acme-owner' });
    expect(back).toMatchObject({ outcome: 'done' });
    expect(back.steps.map((step) => step.does)).toContain(
      'Pause latest on linux-x64: nobody new updates to 1.1.0; installed copies stay, and the fix ships forward',
    );
    expect(feed(app, 'latest-linux.yml')).toMatchObject({ version: '1.1.0', stagingPercentage: 0 });
    const record = JSON.parse(readFileSync(join(app.dir, 'record.json'), 'utf8')) as {
      deployments: { environment: string; ref: string; task: string; state: string }[];
    };
    expect(
      record.deployments
        .filter((each) => each.environment === 'stable' && each.state === 'success')
        .map((each) => [each.ref, each.task]),
    ).toEqual([['v1.0.0', 'marquee:rollback']]);
  });

  it('raises a stale beta when stable moves past it, and a line release enters beta first', () => {
    const app = fixture();
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
    run(app, ['promote', 'v1.0.0', 'stable', '--yes'], { GITHUB_ACTOR: 'acme-owner' });
    app.git('branch', 'release/1.0');
    bump(app, '1.1.0', 'A feature.');
    run(app, ['release', '--yes']);
    app.git('switch', '-q', 'release/1.0');
    bump(app, '1.0.1', 'A fix.');
    run(app, ['release', '--yes']);
    expect(run(app, ['promote', 'v1.0.1', 'stable'], { GITHUB_ACTOR: 'acme-owner' }).refusals[0]!.says).toBe(
      "v1.0.1 isn't running in beta, which stable comes after.",
    );
    expect(feed(app, 'beta-linux.yml').version).toBe('1.0.0');
    expect(run(app, ['promote', 'v1.0.1', 'beta', '--yes'])).toMatchObject({ outcome: 'done' });
    expect(run(app, ['promote', 'v1.0.1', 'stable', '--yes'], { GITHUB_ACTOR: 'acme-owner' })).toMatchObject({
      outcome: 'done',
    });
    expect([feed(app, 'beta-linux.yml').version, feed(app, 'latest-linux.yml').version]).toEqual([
      '1.0.1',
      '1.0.1',
    ]);
    execFileSync('true');
  });
});
