import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from '../context.ts';
import { type JsonObject, printed, sha256 } from '../json.ts';
import { artifactOf, type Work } from './units.ts';

export interface Dependency {
  readonly package: string;
  readonly version: string;
  readonly repository: string;
}

export interface ManifestInput {
  readonly project: string;
  readonly version: string;
  readonly line: string;
  readonly dependencies: readonly Dependency[];
}

export function manifestOf(ctx: Context, work: Work, input: ManifestInput): JsonObject {
  return {
    v: 1,
    project: input.project,
    release: work.tag,
    version: input.version,
    commit: ctx.git.out(['rev-parse', 'HEAD']),
    line: input.line,
    made: ctx
      .now()
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z'),
    built: work.built.map((built) => ({
      unit: built.unit,
      kind: built.kind,
      artifacts: built.files.map((file) => ({ ...artifactOf(file) })),
      ...(built.images ? { images: built.images.map((image) => ({ ...image })) } : {}),
    })),
    kept: work.kept.map((kept) => ({ ...kept })),
    migrations: work.migrations.map((migration) => ({
      unit: migration.unit,
      name: migration.name,
      checksum: migration.checksum,
      kind: migration.kind,
      needs: migration.needs,
    })),
    desktopMinimum: ctx.config.desktopMinimum,
    dependencies: input.dependencies.map((dependency) => ({ ...dependency })),
    gates: work.gates.map((gate) => ({ ...gate })),
  };
}

export function writeManifest(
  ctx: Context,
  work: Work,
  input: ManifestInput,
  extra: readonly string[],
): string[] {
  const manifest = join(work.out, 'manifest.json');
  writeFileSync(manifest, printed(manifestOf(ctx, work, input)));
  const files = [...work.built.flatMap((built) => built.files), ...extra, manifest];
  const sums = files.map((file) => `${artifactOf(file).sha256}  ${artifactOf(file).name}`).join('\n');
  const sumsFile = join(work.out, 'SHA256SUMS');
  writeFileSync(sumsFile, `${sums}\n`);
  return [...files, sumsFile];
}

export const manifestSha = (text: string): string => sha256(text);
