import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bump, fixture, OWNER, run } from './fixture.ts';
import type { Repo } from './helpers.ts';
import { serve, updateFrom } from './updater.ts';

const repos: Repo[] = [];
afterEach(() => repos.splice(0).forEach((each) => each.remove()));

const INSIDE = '00000000-0000-0000-0000-000000000000';
const OUTSIDE = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

function twoReleases(): Repo {
  const app = fixture(repos);
  run(app, ['release', '--yes']);
  run(app, ['promote', 'v1.0.0', 'beta', '--yes']);
  run(app, ['promote', 'v1.0.0', 'stable', '--yes'], OWNER);
  bump(app, '1.1.0', 'A feature.');
  run(app, ['release', '--yes']);
  run(app, ['promote', 'v1.1.0', 'beta', '--yes']);
  return app;
}

describe("the feed, read by electron-updater's own code", () => {
  it('offers each channel its release on every target, with the bytes the release built', async () => {
    const app = twoReleases();
    const feed = await serve(join(app.dir, 'feed'));
    try {
      expect(await updateFrom(feed, { version: '1.0.0', platform: 'linux', arch: 'x64' })).toMatchObject({
        available: false,
        offered: '1.0.0',
      });
      const beta = await updateFrom(
        feed,
        { version: '1.0.0', platform: 'linux', arch: 'x64', channel: 'beta' },
        true,
      );
      expect(beta).toMatchObject({ available: true, offered: '1.1.0' });
      expect(beta.downloaded).toContain('Fixture 1.1.0 for prod on linux-x64');
      const windows = await updateFrom(
        feed,
        { version: '1.0.0', platform: 'win32', arch: 'x64', channel: 'beta' },
        true,
      );
      expect(windows).toMatchObject({ available: true, offered: '1.1.0' });
      expect(windows.downloaded).toContain('Fixture 1.1.0 for prod on windows-x64');
      for (const install of [
        { platform: 'linux', arch: 'arm64' },
        { platform: 'darwin', arch: 'arm64' },
        { platform: 'win32', arch: 'x64' },
      ] as const) {
        expect(await updateFrom(feed, { version: '1.0.0', channel: 'beta', ...install })).toMatchObject({
          available: true,
          offered: '1.1.0',
        });
      }
    } finally {
      feed.close();
    }
  });

  it('rolls a release out to a share of installs, and offers it to nobody new once paused', async () => {
    const app = twoReleases();
    run(app, ['promote', 'v1.1.0', 'stable', '--rollout', '20', '--yes'], OWNER);
    const feed = await serve(join(app.dir, 'feed'));
    try {
      const install = { version: '1.0.0', platform: 'linux', arch: 'x64' } as const;
      expect(await updateFrom(feed, { ...install, stagingId: INSIDE })).toMatchObject({ available: true });
      expect(await updateFrom(feed, { ...install, stagingId: OUTSIDE })).toMatchObject({ available: false });
      expect(run(app, ['rollback', 'stable', '--yes'], OWNER)).toMatchObject({ outcome: 'done' });
      expect(await updateFrom(feed, { ...install, stagingId: INSIDE })).toMatchObject({
        available: false,
        offered: '1.1.0',
      });
    } finally {
      feed.close();
    }
  });
});
