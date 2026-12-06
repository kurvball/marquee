import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEEP = process.argv.includes('--keep');

function run(command: string, args: string[], cwd: string): SpawnSyncReturns<string> {
  return spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function must(command: string, args: string[], cwd: string): string {
  const done = run(command, args, cwd);
  assert.equal(done.status, 0, `${command} ${args.join(' ')} failed:\n${done.stderr}${done.stdout}`);
  return done.stdout;
}

function smoke(): void {
  const work = mkdtempSync(join(tmpdir(), 'marquee-smoke-'));
  try {
    must('pnpm', ['pack', '--pack-destination', work], ROOT);
    const tarball = readdirSync(work).find((name) => name.endsWith('.tgz'));
    assert.ok(tarball, 'pnpm pack wrote no tarball');
    const project = join(work, 'project');
    mkdirSync(project);
    writeFileSync(
      join(project, 'package.json'),
      `${JSON.stringify({ name: 'smoke', version: '1.2.0', private: true, type: 'module' }, null, 2)}\n`,
    );
    must('npm', ['install', '--no-audit', '--no-fund', '--no-package-lock', join(work, tarball)], project);
    const installed = join(project, 'node_modules', '@kurvball', 'marquee');
    for (const file of [
      'dist/cli.js',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/relay/answers.js',
      'dist/relay/static.js',
      'schema/v1/config.schema.json',
      'LICENSE',
      'README.md',
    ]) {
      assert.ok(existsSync(join(installed, file)), `the package has no ${file}`);
    }
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
    const bin = join(project, 'node_modules', '.bin', 'marquee');
    assert.equal(must(bin, ['--version'], project).trim(), manifest.version);
    assert.match(must(bin, ['help'], project), /^Marquee releases a project/);
    assert.equal(run(bin, ['nope'], project).status, 2, 'an unknown command exits with 2');
    must(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { VERSION } from '@kurvball/marquee'; if (!VERSION) process.exit(1);",
      ],
      project,
    );
    writeFileSync(join(project, 'marquee.yaml'), 'units:\n  package: { kind: npm }\n');
    writeFileSync(join(project, 'record.json'), '{"v": 1, "releases": [], "deployments": []}\n');
    must('git', ['init', '-q', '-b', 'main'], project);
    const status = JSON.parse(must(bin, ['status', '--json', '--record', 'file:record.json'], project)) as {
      ok: boolean;
      version: string;
    };
    assert.equal(status.ok, true);
    assert.equal(status.version, '1.2.0');
    process.stdout.write(
      `Smoke: ${tarball} installs, marquee ${manifest.version} runs from it, and reads a record.\n`,
    );
  } finally {
    if (KEEP) process.stdout.write(`Kept ${work}.\n`);
    else rmSync(work, { recursive: true, force: true });
  }
}

smoke();
