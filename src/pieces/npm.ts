import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NpmUnit } from '../config/types.ts';
import { type Context, onRecord, packageName, versionNow } from '../context.ts';
import type { Refusal, Step } from '../plan.ts';
import { compareVersions, formatVersion, parseVersion, versionOfTag } from '../semver.ts';
import { sha256 } from '../json.ts';

const TRUSTED_NPM = '11.5.1';

export function tarballOf(ctx: Context, unit: NpmUnit, tag: string): string {
  const name = packageName(ctx, unit.dir).replace(/^@/, '').replace('/', '-');
  return `${name}-${formatVersion(versionOfTag(ctx.config.tag, tag) ?? versionNow(ctx.config))}.tgz`;
}

export function npmAuthOf(ctx: Context): { says: string } | { refusal: Refusal } {
  if (ctx.env.NODE_AUTH_TOKEN)
    return {
      says: 'With the token in NODE_AUTH_TOKEN. Trusted publishing needs no stored token: see the npm guide.',
    };
  if (!ctx.env.ACTIONS_ID_TOKEN_REQUEST_URL) {
    return {
      refusal: {
        gate: 'npm',
        says: "NPM_PUBLISH is on, and this job has neither npm's trusted publishing (the workflow's `id-token: write`) nor a token in NODE_AUTH_TOKEN.",
      },
    };
  }
  const said = ctx.run('npm', ['--version']).stdout.trim();
  const version = parseVersion(said);
  const recent = version !== null && compareVersions(version, parseVersion(TRUSTED_NPM)!) >= 0;
  return recent
    ? {
        says: "Through npm's trusted publishing, with this workflow's own identity and no stored token. npm adds provenance when the repository is public.",
      }
    : {
        refusal: {
          gate: 'npm',
          says: `npm's trusted publishing needs npm ${TRUSTED_NPM} or later, and this job has ${said || 'no npm'}: install a newer one before the release.`,
        },
      };
}

export interface Publishing {
  readonly unit: NpmUnit;
  readonly tag: string;
  readonly distTag: string;
  readonly out: string;
  readonly download: boolean;
  readonly says: string | null;
}

export function publishSteps(ctx: Context, publishing: Publishing): Step[] {
  const { unit, tag, distTag, out } = publishing;
  const packed = tarballOf(ctx, unit, tag);
  const tarball = join(out, packed);
  const argv = ['publish', tarball, '--tag', distTag, '--access', 'public'];
  const fetched: Step[] = publishing.download
    ? [
        {
          piece: 'npm',
          does: `Download ${packed} from ${tag}'s Release, and check it against its SHA256SUMS`,
          call: onRecord(ctx, `gh release download ${tag} --pattern ${packed}`, `${tag}'s ${packed}`),
          act: () => {
            const file = ctx.record.download(tag, packed, out);
            const sums = ctx.record.asset(tag, 'SHA256SUMS') ?? '';
            if (file === null) throw new Error(`${tag}'s Release has no ${packed}.`);
            const sum = sha256(readFileSync(file));
            if (!sums.split('\n').includes(`${sum}  ${packed}`)) {
              throw new Error(
                `${packed} doesn't match ${tag}'s SHA256SUMS: it isn't what the release built.`,
              );
            }
            return sum.slice(0, 12);
          },
        },
      ]
    : [];
  return [
    ...fetched,
    {
      piece: 'npm',
      does: `Publish ${tag} to npm under the dist-tag ${distTag}`,
      run: ['npm', ...argv],
      ...(publishing.says === null ? {} : { note: publishing.says }),
      act: () => {
        const ran = ctx.run('npm', argv, { cwd: ctx.config.root });
        if (ran.status !== 0) throw new Error(`npm publish failed: ${`${ran.stderr}${ran.stdout}`.trim()}`);
        return undefined;
      },
    },
  ];
}
