import { type Context, versionNow } from '../context.ts';
import type { JsonObject } from '../json.ts';
import { environmentOf, liveIn, openLines, productionOf } from '../rings.ts';
import { formatVersion } from '../semver.ts';

export interface RingState {
  readonly ring: string;
  readonly environment: string;
  readonly release: string | null;
  readonly deployment: string | null;
  readonly since: string | null;
  readonly by: string | null;
}

export interface Status {
  readonly record: string;
  readonly repository: string | null;
  readonly version: string;
  readonly rings: readonly RingState[];
  readonly production: ReturnType<typeof productionOf>;
  readonly lines: ReturnType<typeof openLines>;
}

export function statusOf(ctx: Context): Status {
  const rings = ctx.config.rings.map((ring): RingState => {
    const environment = environmentOf(ctx.config, ring, ctx.config.lines.main);
    const live = liveIn(ctx, environment);
    return {
      ring: ring.name,
      environment,
      release: live?.ref ?? null,
      deployment: live?.id ?? null,
      since: live?.createdAt ?? null,
      by: live?.creator ?? null,
    };
  });
  return {
    record: ctx.record.where,
    repository: ctx.repository,
    version: formatVersion(versionNow(ctx.config)),
    rings,
    production: productionOf(ctx),
    lines: openLines(ctx),
  };
}

const SOURCES = {
  deployment: (id: string | null) => `from Deployment ${id ?? ''}`.trim(),
  release: () => 'from the newest Release on main, since no Deployment records it',
  tag: () => 'from the highest version tag on main, since no Release or Deployment records it',
  none: () => '',
} as const;

function table(rows: readonly (readonly string[])[]): string[] {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
  return rows.map((row) =>
    row
      .map((cell, i) => cell.padEnd(widths[i]!))
      .join('  ')
      .trimEnd(),
  );
}

export function statusText(status: Status): string {
  const lines = [`Marquee reads ${status.record}.`, `The version file says ${status.version}.`, ''];
  lines.push(
    ...table([
      ['Ring', 'Runs', 'Since', 'By', 'Deployment'],
      ...status.rings.map((ring) => [
        ring.environment,
        ring.release ?? '(nothing)',
        ring.since?.slice(0, 10) ?? '',
        ring.by ?? '',
        ring.deployment ?? '',
      ]),
    ]),
  );
  const production = status.production;
  lines.push(
    '',
    production.tag === null
      ? 'Production runs nothing yet: no Deployment, Release or version tag records a release.'
      : `Production runs ${production.tag}, ${SOURCES[production.source](production.deployment)}.`,
  );
  lines.push('', status.lines.length === 0 ? 'No release line is open.' : 'Open lines:');
  for (const line of status.lines) {
    const runs =
      line.runsIn.length > 0
        ? `runs in ${line.runsIn.join(', ')}`
        : line.latest === null
          ? 'has no release of its own yet'
          : 'no ring runs it: delete its branch to close it';
    lines.push(`  ${line.name}  ${line.latest ?? '(no release yet)'}  ${runs}`);
  }

  return `${lines.join('\n')}\n`;
}

export const statusJson = (status: Status): JsonObject => ({
  v: 1,
  ok: true,
  record: status.record,
  repository: status.repository,
  version: status.version,
  rings: status.rings.map((ring) => ({ ...ring })),
  production: { ...status.production },
  lines: status.lines.map((line) => ({ ...line, runsIn: [...line.runsIn] })),
});
