import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [identity, target] = process.argv.slice(2);
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const out = join('out', identity, target);
mkdirSync(out, { recursive: true });
const [os, arch] = target.split('-');
const installer =
  os === 'macos'
    ? `Fixture-${version}-${arch}-mac.zip`
    : os === 'windows'
      ? `Fixture-Setup-${version}.exe`
      : `Fixture-${version}-${arch === 'x64' ? 'x86_64' : arch}.AppImage`;
const bytes = Buffer.from(`Fixture ${version} for ${identity} on ${target}\n`.repeat(64));
writeFileSync(join(out, installer), bytes);
const sha512 = createHash('sha512').update(bytes).digest('base64');
const feed =
  os === 'macos'
    ? 'latest-mac.yml'
    : os === 'windows'
      ? 'latest.yml'
      : arch === 'arm64'
        ? 'latest-linux-arm64.yml'
        : 'latest-linux.yml';
writeFileSync(
  join(out, feed),
  [
    `version: ${version}`,
    'files:',
    `  - url: ${installer}`,
    `    sha512: ${sha512}`,
    `    size: ${bytes.length}`,
    `path: ${installer}`,
    `sha512: ${sha512}`,
    `releaseDate: '2026-12-03T12:00:00.000Z'`,
    '',
  ].join('\n'),
);
