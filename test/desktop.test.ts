import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configFrom } from '../src/config/load.ts';
import { renamedByGitHub } from '../src/pieces/desktop.ts';
import { applyMove } from '../src/pieces/feed.ts';
import { bump, feed, fixture as desktopFixture, OWNER, run } from './fixture.ts';
import { cli, type Repo } from './helpers.ts';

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
        'app-prod-windows-x64-Fixture-Setup-1.0.0.exe',
        'app-prod-windows-x64-Fixture-Setup-1.0.0.exe.sig',
        'app-prod-windows-x64-latest.yml',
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

  it('seals parts every runner signed, in a job outside the custody environment', () => {
    const app = fixture();
    for (const target of ['linux-x64', 'linux-arm64', 'macos-arm64', 'windows-x64'])
      expect(
        run(app, ['build', 'app', '--identity', 'prod', '--target', target, '--yes'], {
          GITHUB_ACTIONS: 'true',
          MARQUEE_ENVIRONMENT: 'release',
        }),
      ).toMatchObject({ code: 0, outcome: 'done' });
    const sealed = run(app, ['release'], { GITHUB_ACTIONS: 'true' });
    expect(sealed.refusals).toEqual([]);
    expect(sealed.steps.map((step) => step.does).join('\n')).not.toContain('Sign app');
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

  it("rolls a ring back when the older servers accept what its channels offer, and refuses when they don't", () => {
    const app = fixture();
    app.commit('The servers take 1.0.0 and later', {
      'marquee.yaml': `${readFileSync(join(app.dir, 'marquee.yaml'), 'utf8')}desktop-minimum: 1.0.0\n`,
    });
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
    bump(app, '1.1.0', 'A feature.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
    expect(run(app, ['rollback', 'beta']).refusals).toEqual([]);
    const file = join(app.dir, 'feed', 'beta-linux.yml');
    app.write('feed/beta-linux.yml', readFileSync(file, 'utf8').replace('version: 1.1.0', 'version: 0.9.0'));
    expect(run(app, ['rollback', 'beta']).refusals).toEqual([
      {
        gate: 'range',
        says: "beta offers app 0.9.0 on linux-x64, which v1.0.0's servers don't accept (they need 1.0.0 or later): ship a fix forward instead.",
      },
    ]);
  });

  it('finishes a staged rollout, does nothing once the feed matches, and never lets a channel fall behind', () => {
    const app = fixture();
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
    run(app, ['promote', 'v1.0.0', 'stable', '--rollout', '20', '--yes'], OWNER);
    expect(feed(app, 'latest-linux.yml').stagingPercentage).toBe(20);
    expect(run(app, ['promote', 'v1.0.0', 'stable', '--yes'], OWNER)).toMatchObject({ outcome: 'done' });
    expect(feed(app, 'latest-linux.yml')).not.toHaveProperty('stagingPercentage');
    const again = cli(app.dir, ['promote', 'v1.0.0', 'stable', '--record', 'file:record.json'], {
      ...OWNER,
      GITHUB_REPOSITORY: 'acme/fixture',
    });
    expect(again.out).toContain('v1.0.0 already runs in stable, and its channels offer it as asked.');
    bump(app, '1.1.0', 'A feature.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
    run(app, ['promote', 'v1.1.0', 'stable', '--yes'], OWNER);
    expect(run(app, ['promote', 'v1.0.0', 'beta']).refusals).toContainEqual({
      gate: 'channels',
      says: 'latest offers 1.1.0 on linux-x64, newer than 1.0.0, so beta would fall behind it.',
    });
  });

  it('keeps a line release from replacing a newer one, and lets it pass a ring that runs newer', () => {
    const app = fixture();
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
    run(app, ['promote', 'v1.0.0', 'stable', '--yes'], OWNER);
    app.git('branch', 'release/1.0');
    bump(app, '1.1.0', 'A feature.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
    app.git('switch', '-q', 'release/1.0');
    bump(app, '1.0.1', 'A fix.');
    run(app, ['release', '--yes']);
    expect(run(app, ['promote', 'v1.0.1', 'beta']).refusals).toEqual([
      {
        gate: 'after',
        says: "beta runs v1.1.0, newer than v1.0.1 from release/1.0: a line's release never replaces a newer one.",
      },
    ]);
    expect(run(app, ['promote', 'v1.0.1', 'stable', '--yes'], OWNER)).toMatchObject({ outcome: 'done' });
    expect([feed(app, 'beta-linux.yml').version, feed(app, 'latest-linux.yml').version]).toEqual([
      '1.1.0',
      '1.0.1',
    ]);
  });

  it('refuses a promotion into a ring with approvers when nobody it can name runs it, and rolls back only once', () => {
    const app = fixture();
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
    expect(run(app, ['promote', 'v1.0.0', 'stable']).refusals).toEqual([]);
    expect(run(app, ['promote', 'v1.0.0', 'stable', '--yes']).refusals).toEqual([
      {
        gate: 'approval',
        says: 'Nobody Marquee can name runs this, and stable takes only @acme-owner: run it where GITHUB_ACTOR or your gh login says who you are.',
      },
    ]);
    expect(
      run(app, ['promote', 'v1.0.0', 'stable', '--yes'], {
        GITHUB_ACTOR: 'acme-owner',
        GITHUB_TRIGGERING_ACTOR: 'someone',
      }).refusals[0]!.says,
    ).toBe("@someone isn't one of stable's approvers (@acme-owner).");
    run(app, ['promote', 'v1.0.0', 'stable', '--yes'], OWNER);
    bump(app, '1.1.0', 'A feature.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
    run(app, ['promote', 'v1.1.0', 'stable', '--yes'], OWNER);
    expect(run(app, ['rollback', 'stable', '--yes'], OWNER)).toMatchObject({ outcome: 'done' });
    const twice = cli(app.dir, ['rollback', 'stable', '--record', 'file:record.json'], OWNER);
    expect(twice.out).toContain('No earlier release ran in stable: there is nothing to roll back to.');
  });

  it('goes back to a release a rollback left once it ran again, says when it resumes a paused channel, and keeps rings from going back', () => {
    const app = fixture();
    const owner = (args: string[]) => run(app, args, OWNER);
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
    owner(['promote', 'v1.0.0', 'stable', '--yes']);
    bump(app, '1.1.0', 'A feature.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
    owner(['promote', 'v1.1.0', 'stable', '--yes']);
    owner(['rollback', 'stable', '--yes']);
    expect(owner(['promote', 'v1.1.0', 'stable']).steps.map((step) => step.does)).toContain(
      'Resume app 1.1.0 on latest for linux-x64, which a rollback paused,',
    );
    owner(['promote', 'v1.1.0', 'stable', '--yes']);
    bump(app, '1.2.0', 'Another.');
    run(app, ['release', '--yes']);
    run(app, ['promote', 'v1.2.0', 'beta', '--yes']);
    owner(['promote', 'v1.2.0', 'stable', '--yes']);
    expect(owner(['promote', 'v1.1.0', 'stable']).refusals).toEqual([
      {
        gate: 'after',
        says: 'stable runs v1.2.0, newer than v1.1.0: going back is a rollback, with marquee rollback stable.',
      },
    ]);
    const back = cli(app.dir, ['rollback', 'stable', '--record', 'file:record.json'], OWNER);
    expect(back.out).toContain('It goes back to v1.1.0, which ran there before.');
  });

  it('refuses a built file whose name GitHub would change as a Release asset', () => {
    const app = fixture();
    app.write(
      'marquee.yaml',
      readFileSync(join(app.dir, 'marquee.yaml'), 'utf8').replace(
        'build: node scripts/build.mjs {identity} {target}',
        'build: \'node scripts/build.mjs {identity} {target} && cp out/{identity}/{target}/latest*.yml "out/{identity}/{target}/Fixture Setup 1.0.0.exe"\'',
      ),
    );
    app.commit('Name the installer as electron-builder does by default');
    const renamed =
      'Step 1 failed: GitHub renames a Release asset named "Fixture Setup 1.0.0.exe", so the feed would name a file the Release doesn\'t hold';
    const built = run(app, ['build', 'app', '--identity', 'prod', '--target', 'windows-x64', '--yes']);
    expect(built).toMatchObject({ code: 1, outcome: 'failed' });
    expect(built.error).toContain(renamed);
    expect(existsSync(join(app.dir, 'out/prod/windows-x64/Fixture Setup 1.0.0.exe.sig'))).toBe(false);
    const released = run(app, ['release', '--yes']);
    expect(released).toMatchObject({ code: 1, outcome: 'failed' });
    expect(released.error).toContain('GitHub renames a Release asset named "Fixture Setup 1.0.0.exe", so');
  });

  it('refuses such a name among the files a runner built, and knows the names GitHub keeps', () => {
    const app = fixture();
    const parts = '.marquee/parts/app/prod/windows-x64';
    app.write(`${parts}/Fixture Setup 1.0.0.exe`, 'built on a runner\n');
    app.write(`${parts}.json`, `${JSON.stringify({ v: 1, commit: app.git('rev-parse', 'HEAD') })}\n`);
    const released = run(app, ['release', '--yes']);
    expect(released).toMatchObject({ code: 1, outcome: 'failed' });
    expect(released.error).toContain('GitHub renames a Release asset named "Fixture Setup 1.0.0.exe", so');
    expect(
      renamedByGitHub([
        'Fixture-Setup-1.0.0.exe',
        'app_1.0.0+build@x64.AppImage',
        'latest.yml',
        'Fixture Setup.exe',
        'Fixture..exe',
        'Fixture.',
        '.hidden',
        'Café.exe',
        'Fixture(1).exe',
      ]),
    ).toEqual(['Fixture Setup.exe', 'Fixture..exe', 'Fixture.', '.hidden', 'Café.exe', 'Fixture(1).exe']);
  });

  it('refuses two targets that would share a channel file, and a feed file naming an installer that is not there', () => {
    expect(() =>
      configFrom('marquee.yaml', {
        units: {
          app: {
            kind: 'electron',
            identities: ['prod'],
            targets: ['macos-arm64', 'macos-x64'],
            build: 'x',
            out: 'out',
          },
        },
      }),
    ).toThrow('`units.app.targets` has macos-arm64 and macos-x64, which would share <channel>-mac.yml');
    const app = fixture();
    app.write(
      'built/latest-linux.yml',
      'version: 1.0.0\nfiles:\n  - url: gone.AppImage\n    sha512: x\n    size: 1\npath: gone.AppImage\nsha512: x\nreleaseDate: now\n',
    );
    expect(() =>
      applyMove(
        join(app.dir, 'feed'),
        { channel: 'beta', target: 'linux-x64', from: null, to: '1.0.0', percent: null, paused: false },
        join(app.dir, 'built'),
      ),
    ).toThrow("latest-linux.yml names gone.AppImage, which linux-x64's files don't hold.");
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
  });
});
