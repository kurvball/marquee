import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changelogSection } from './changelog.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DRY = process.argv.includes('--dry-run');
const MAIN = process.env.RELEASE_MAIN_BRANCH || 'main';

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
}

function attempt(command: string, args: string[]) {
  return spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' });
}

function run(command: string, args: string[], options: { quiet?: boolean } = {}): string {
  const done = attempt(command, args);
  if (done.status !== 0) {
    const said = done.error?.message ?? `${done.stderr ?? ''}${done.stdout ?? ''}`;
    throw new Error(`${command} ${args.join(' ')} failed:\n${said}`);
  }
  if (!options.quiet && done.stdout.trim()) process.stdout.write(done.stdout);
  return done.stdout.trim();
}

function act(command: string, args: string[]): void {
  if (DRY) process.stdout.write(`would run: ${command} ${args.join(' ')}\n`);
  else run(command, args);
}

const succeeds = (command: string, args: string[]): boolean => attempt(command, args).status === 0;

function tagState(tag: string): 'none' | 'here' | 'elsewhere' {
  attempt('git', ['fetch', '--quiet', 'origin', `refs/tags/${tag}:refs/tags/${tag}`]);
  if (!succeeds('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`])) return 'none';
  return succeeds('git', ['merge-base', '--is-ancestor', tag, 'HEAD']) ? 'here' : 'elsewhere';
}

export function recordRelease(file: string | undefined, packageName: string, tag: string | null): void {
  if (!file) return;
  appendFileSync(file, tag ? `${JSON.stringify({ type: 'git-tag', tag, packageName })}\n` : '');
}

export function branchOf(): string {
  return process.env.GITHUB_REF_NAME || run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { quiet: true });
}

export function distTagOf(branch: string, version: string, main: string = MAIN): string {
  return branch === main ? 'latest' : `release-${version.split('.')[0]}.x`;
}

function release(): void {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Manifest;
  const tag = `v${manifest.version}`;
  const npm = process.env.NPM_PUBLISH === 'true';
  if (npm && manifest.private) {
    throw new Error('NPM_PUBLISH is on, but package.json says "private": true: take it out to publish.');
  }
  const state = tagState(tag);
  if (state === 'elsewhere') {
    throw new Error(
      `${tag} already exists on another line, so this branch can't release ${manifest.version}: give it the next version with a changeset.`,
    );
  }
  const notes = changelogSection(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), manifest.version);
  if (!notes) throw new Error(`CHANGELOG.md has no section for ${manifest.version}.`);
  const branch = branchOf();
  const released = succeeds('gh', ['release', 'view', tag]);
  const published =
    !npm ||
    attempt('npm', ['view', `${manifest.name}@${manifest.version}`, 'version']).stdout?.trim() ===
      manifest.version;
  if (state === 'here' && released && published) {
    recordRelease(process.env.CHANGESETS_OUTPUT, manifest.name, null);
    process.stdout.write(`${tag} is already released: nothing to do.\n`);
    return;
  }
  const work = mkdtempSync(join(tmpdir(), 'marquee-release-'));
  try {
    run('pnpm', ['pack', '--pack-destination', work], { quiet: true });
    const tarball = join(
      work,
      readdirSync(work).find((file) => file.endsWith('.tgz'))!,
    );
    const notesFile = join(work, 'notes.md');
    writeFileSync(notesFile, `${notes}\n`);
    if (state === 'none') {
      act('git', ['tag', '-a', tag, '-m', `${manifest.name} ${manifest.version}`]);
      act('git', ['push', 'origin', `refs/tags/${tag}`]);
    }
    if (!released) {
      const flags = [
        '--title',
        tag,
        '--notes-file',
        notesFile,
        '--verify-tag',
        `--latest=${branch === MAIN}`,
      ];
      act('gh', ['release', 'create', tag, tarball, ...flags]);
    }
    if (npm && !published) {
      act('npm', ['publish', tarball, '--tag', distTagOf(branch, manifest.version), '--access', 'public']);
    }
    if (!npm)
      process.stdout.write('npm: off (set the repository variable NPM_PUBLISH to true to publish).\n');
    if (!DRY) recordRelease(process.env.CHANGESETS_OUTPUT, manifest.name, tag);
    process.stdout.write(`${DRY ? 'Would release' : 'Released'} ${tag}.\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) release();
