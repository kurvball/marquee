import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import runtime from 'builder-util-runtime';
import updater from 'electron-updater';

const [feed, channel, expected] = process.argv.slice(2);

class NodeExecutor extends runtime.HttpExecutor {
  createRequest(options, callback) {
    return request(options, callback);
  }

  download(url, destination, options) {
    return options.cancellationToken.createPromise((resolve, reject, onCancel) => {
      const requestOptions = { headers: options.headers ?? undefined };
      runtime.configureRequestUrl(url, requestOptions);
      runtime.configureRequestOptions(requestOptions);
      this.doDownload(
        requestOptions,
        {
          destination,
          options,
          onCancel,
          callback: (error) => (error ? reject(error) : resolve(destination)),
          responseHandler: null,
        },
        0,
      );
    });
  }
}

const server = createServer((req, res) => {
  const file = join(feed, decodeURIComponent(new URL(req.url ?? '/', 'http://feed').pathname));
  if (existsSync(file)) res.writeHead(200).end(readFileSync(file));
  else res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

let failed = false;
for (const { platform, arch } of [
  { platform: 'linux', arch: 'x64' },
  { platform: 'linux', arch: 'arm64' },
  { platform: 'win32', arch: 'x64' },
]) {
  const dir = mkdtempSync(join(tmpdir(), 'fixture-updater-'));
  writeFileSync(
    join(dir, 'app-update.yml'),
    `provider: generic\nurl: ${url}\nupdaterCacheDirName: fixture\n`,
  );
  process.env.APPIMAGE = join(dir, 'Fixture.AppImage');
  process.env.TEST_UPDATER_ARCH = arch;
  const Updater = platform === 'win32' ? updater.NsisUpdater : updater.AppImageUpdater;
  const app = new Updater(null, {
    version: '0.9.0',
    name: 'Fixture',
    isPackaged: true,
    appUpdateConfigPath: join(dir, 'app-update.yml'),
    userDataPath: dir,
    baseCachePath: dir,
    whenReady: () => Promise.resolve(),
    relaunch: () => undefined,
    quit: () => undefined,
    onQuit: () => undefined,
  });
  Object.assign(app, { httpExecutor: new NodeExecutor(), _testOnlyOptions: { platform } });
  app.logger = null;
  app.autoDownload = false;
  app.disableDifferentialDownload = true;
  app.channel = channel;
  const result = await app.checkForUpdates();
  const files = result.isUpdateAvailable ? await app.downloadUpdate() : [];
  const ok = result.isUpdateAvailable && result.updateInfo.version === expected && files.length > 0;
  failed ||= !ok;
  console.log(
    JSON.stringify({
      platform,
      arch,
      channel,
      offered: result.updateInfo.version,
      downloaded: files.length > 0,
      ok,
    }),
  );
  rmSync(dir, { recursive: true, force: true });
}
server.close();
process.exit(failed ? 1 : 0);
