import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from '../context.ts';
import { isObject, parseJson } from '../json.ts';
import type { Refusal } from '../plan.ts';
import { isSnapshot, parseVersion } from '../semver.ts';
import type { Dependency } from './manifest.ts';

export function installedVersion(ctx: Context, name: string): string | null {
  const file = join(ctx.config.root, 'node_modules', ...name.split('/'), 'package.json');
  if (!existsSync(file)) return null;
  const parsed = parseJson(readFileSync(file, 'utf8'));
  const version = parsed.ok && isObject(parsed.value) ? parsed.value.version : undefined;
  return typeof version === 'string' ? version : null;
}

export function familyOf(ctx: Context): { dependencies: Dependency[]; refusals: Refusal[] } {
  const dependencies: Dependency[] = [];
  const refusals: Refusal[] = [];
  for (const each of ctx.config.family) {
    const version = installedVersion(ctx, each.package);
    if (version === null) {
      refusals.push({
        gate: 'family',
        says: `${each.package} isn't installed: install the project's dependencies first.`,
      });
      continue;
    }
    dependencies.push({ package: each.package, version, repository: each.repository });
    const parsed = parseVersion(version);
    if (
      parsed === null ||
      isSnapshot(parsed) ||
      parsed.pre.some((part) => /snapshot|canary|next/i.test(part))
    ) {
      refusals.push({
        gate: 'family',
        says: `${each.package} ${version} is a snapshot: release ${each.package} first, then depend on that release.`,
      });
      continue;
    }
    const ran = ctx.run('gh', [
      'api',
      `repos/${each.repository}/releases/tags/v${version}`,
      '--jq',
      '.draft',
    ]);
    if (ran.status !== 0 || ran.stdout.trim() !== 'false') {
      refusals.push({
        gate: 'family',
        says: `${each.package} ${version} has no published Release v${version} in ${each.repository}.`,
      });
    }
  }
  return { dependencies, refusals };
}

export function lineRefusals(
  now: readonly Dependency[],
  before: readonly Dependency[],
  line: string,
): Refusal[] {
  return now.flatMap((dependency) => {
    const was = before.find((each) => each.package === dependency.package);
    const a = was ? parseVersion(was.version) : null;
    const b = parseVersion(dependency.version);
    if (!a || !b || (a.major === b.major && a.minor === b.minor)) return [];
    return [
      {
        gate: 'family',
        says: `${dependency.package} moved from ${was!.version} to ${dependency.version} on ${line}: a line takes only patches of the minor it had.`,
      },
    ];
  });
}

export function changedDependencies(now: readonly Dependency[], before: readonly Dependency[]): string[] {
  return now.flatMap((dependency) => {
    const was = before.find((each) => each.package === dependency.package);
    if (was?.version === dependency.version) return [];
    return [`- ${dependency.package}: ${was ? `${was.version} → ` : 'new, '}${dependency.version}`];
  });
}
