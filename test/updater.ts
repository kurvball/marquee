import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  type ClientRequest,
  createServer,
  type IncomingMessage,
  request,
  type RequestOptions,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  configureRequestOptions,
  configureRequestUrl,
  type DownloadOptions,
  HttpExecutor,
} from 'builder-util-runtime';
import { AppImageUpdater, NsisUpdater } from 'electron-updater';

class NodeExecutor extends HttpExecutor<ClientRequest> {
  createRequest(options: RequestOptions, callback: (response: IncomingMessage) => void): ClientRequest {
    return request(options, callback);
  }

  download(url: URL, destination: string, options: DownloadOptions): Promise<string> {
    return options.cancellationToken.createPromise<string>((resolve, reject, onCancel) => {
      const requestOptions: RequestOptions = { headers: options.headers ?? undefined };
      configureRequestUrl(url, requestOptions);
      configureRequestOptions(requestOptions);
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

export interface Feed {
  readonly url: string;
  close(): void;
}

export async function serve(folder: string): Promise<Feed> {
  const server = createServer((req, res) => {
    const file = join(folder, decodeURIComponent(new URL(req.url ?? '/', 'http://feed').pathname));
    if (existsSync(file)) res.writeHead(200).end(readFileSync(file));
    else res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => server.close() };
}

export interface Install {
  readonly version: string;
  readonly platform: 'linux' | 'darwin' | 'win32';
  readonly arch: 'x64' | 'arm64';
  readonly channel?: string;
  readonly stagingId?: string;
}

export interface Offer {
  readonly available: boolean;
  readonly offered: string;
  readonly downloaded: string | null;
}

export async function updateFrom(feed: Feed, install: Install, download = false): Promise<Offer> {
  const dir = mkdtempSync(join(tmpdir(), 'marquee-updater-'));
  writeFileSync(
    join(dir, 'app-update.yml'),
    `provider: generic\nurl: ${feed.url}\nupdaterCacheDirName: fixture\n`,
  );
  if (install.stagingId) writeFileSync(join(dir, '.updaterId'), install.stagingId);
  const was = { appimage: process.env.APPIMAGE, arch: process.env.TEST_UPDATER_ARCH };
  process.env.APPIMAGE = join(dir, 'Fixture.AppImage');
  process.env.TEST_UPDATER_ARCH = install.arch;
  try {
    const Updater = install.platform === 'win32' ? NsisUpdater : AppImageUpdater;
    const updater = new Updater(null, {
      version: install.version,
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
    Object.assign(updater, {
      httpExecutor: new NodeExecutor(),
      _testOnlyOptions: { platform: install.platform },
    });
    updater.logger = null;
    updater.autoDownload = false;
    updater.disableDifferentialDownload = true;
    if (install.channel) updater.channel = install.channel;
    const result = await updater.checkForUpdates();
    if (result === null) throw new Error('electron-updater checked nothing.');
    const files = download && result.isUpdateAvailable ? await updater.downloadUpdate() : [];
    return {
      available: result.isUpdateAvailable,
      offered: result.updateInfo.version,
      downloaded: files[0] === undefined ? null : readFileSync(files[0], 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
    process.env.APPIMAGE = was.appimage ?? '';
    process.env.TEST_UPDATER_ARCH = was.arch ?? '';
    if (was.appimage === undefined) delete process.env.APPIMAGE;
    if (was.arch === undefined) delete process.env.TEST_UPDATER_ARCH;
  }
}
