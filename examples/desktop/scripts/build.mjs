import { execFileSync } from 'node:child_process';

const [identity, target] = process.argv.slice(2);
const [os, arch] = target.split('-');
if (process.env.FIXTURE_BUILD === 'electron-builder') {
  execFileSync(
    'npx',
    [
      '--no-install',
      'electron-builder',
      `--${os === 'macos' ? 'mac' : os}`,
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
