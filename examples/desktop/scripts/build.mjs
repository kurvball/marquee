import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const [identity, target] = process.argv.slice(2);
const [os, arch] = target.split('-');
if (process.env.FIXTURE_BUILD === 'electron-builder') {
  execFileSync(
    process.execPath,
    [
      createRequire(import.meta.url).resolve('electron-builder/cli.js'),
      `--${{ macos: 'mac', windows: 'win' }[os] ?? os}`,
      `--${arch}`,
      '--publish',
      'never',
      `-c.directories.output=out/${identity}/${target}`,
    ],
    { stdio: 'inherit' },
  );
} else {
  execFileSync(process.execPath, ['scripts/stub-build.mjs', identity, target], { stdio: 'inherit' });
}
