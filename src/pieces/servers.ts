import type { Ring, Target } from '../config/types.ts';
import type { Refusal, Step } from '../plan.ts';
import { fill, quote } from '../shell.ts';

export interface ManifestImages {
  readonly release: string;
  readonly built: readonly {
    unit: string;
    kind: string;
    images?: readonly { name: string; digest: string }[];
  }[];
  readonly kept: readonly { unit: string; kind: string; from: string }[];
  readonly migrations: readonly { unit: string; name: string; kind: string; needs: string | null }[];
}

export interface Image {
  readonly unit: string;
  readonly ref: string;
  readonly from: string;
}

export const PLAN_MODE = 'plan mode in this version: --yes refuses it';

const planOnly = (what: string) => (): never => {
  throw new Error(`${what} is ${PLAN_MODE}.`);
};

export function imageOf(
  read: (tag: string) => ManifestImages | null,
  manifest: ManifestImages,
  unit: string,
): Image | null {
  let at: ManifestImages | null = manifest;
  for (let hops = 0; at !== null && hops < 50; hops += 1) {
    const built = at.built.find((each) => each.unit === unit)?.images?.[0];
    if (built) return { unit, ref: `${built.name}@${built.digest}`, from: at.release };
    const from: string | undefined = at.kept.find((each) => each.unit === unit)?.from;
    at = from === undefined ? null : read(from);
  }
  return null;
}

export const revisionSuffix = (tag: string, input: string | null): string =>
  `${tag.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${input ? `-${input.slice(0, 7)}` : ''}`.replace(
    /^-+|-+$/g,
    '',
  );

interface CloudRun {
  readonly project: string;
  readonly region: string;
  readonly services: Readonly<Record<string, string>>;
  readonly worker: string | null;
  readonly candidate: string;
  readonly smoke: string | null;
  readonly jobs: string | null;
}

export function cloudRunOf(target: Target): CloudRun {
  const options = target.options;
  return {
    project: String(options.project),
    region: String(options.region),
    services: (options.services ?? {}) as Record<string, string>,
    worker: typeof options.worker === 'string' ? options.worker : null,
    candidate: typeof options.candidate === 'string' ? options.candidate : 'candidate',
    smoke: typeof options.smoke === 'string' ? options.smoke : null,
    jobs: typeof options.jobs === 'string' ? options.jobs : null,
  };
}

const where = (run: CloudRun): string => `--project=${run.project} --region=${run.region}`;

export interface ServerPlan {
  readonly steps: Step[];
  readonly refusals: Refusal[];
  readonly revisions: Record<string, string>;
}

export function serverSteps(
  ring: Ring,
  target: Target,
  images: readonly Image[],
  suffix: string,
  input: { readonly path: string; readonly commit: string } | null,
): ServerPlan {
  const run = cloudRunOf(target);
  const units = Object.keys(run.services);
  const refusals: Refusal[] = units
    .filter((unit) => !images.some((image) => image.unit === unit))
    .map((unit) => ({
      gate: 'release',
      says: `The manifest holds no image for ${unit}, which ${target.name} runs.`,
    }));
  const ordered = [
    ...units.filter((unit) => unit === run.worker),
    ...units.filter((unit) => unit !== run.worker),
  ];
  const revisions = Object.fromEntries(
    ordered.map((unit) => [run.services[unit]!, `${run.services[unit]}-${suffix}`]),
  );
  const settings = input ? `, with ${input.path} at ${input.commit.slice(0, 12)}` : '';
  const steps: Step[] = [
    {
      piece: 'servers',
      does: `Read the revisions each service serves now, so ${ring.name} can be rolled back to them`,
      call: ordered
        .map((unit) => `gcloud run services describe ${run.services[unit]} ${where(run)}`)
        .join('; '),
      act: planOnly('Cloud Run'),
    },
  ];
  for (const unit of [
    ...ordered.filter((each) => each !== run.worker),
    ...ordered.filter((each) => each === run.worker),
  ]) {
    const service = run.services[unit]!;
    const image = images.find((each) => each.unit === unit);
    const candidate = unit === run.worker ? '' : ` --tag=${run.candidate}`;
    steps.push({
      piece: 'servers',
      does: `Deploy ${service} from ${unit}'s image${image && image.from !== suffix ? ` (built at ${image.from})` : ''} as a revision with no traffic${candidate ? `, tagged ${run.candidate}` : ''}${settings}`,
      call: `gcloud run deploy ${service} --image=${image?.ref ?? '<image>'} --no-traffic --revision-suffix=${suffix}${candidate} ${where(run)}`,
      act: planOnly('Cloud Run'),
    });
  }
  const front = ordered.find((unit) => unit !== run.worker);
  if (run.smoke !== null && front !== undefined) {
    const url = `https://${run.candidate}---${run.services[front]}.run.app/`;
    steps.push({
      piece: 'servers',
      does: `Smoke the candidate at ${url}`,
      shell: fill(run.smoke, { url }),
      act: planOnly('Cloud Run'),
    });
  }
  if (run.jobs !== null) {
    steps.push({
      piece: 'servers',
      does: 'Check the jobs before traffic moves',
      shell: run.jobs,
      act: planOnly('Cloud Run'),
    });
  }
  for (const unit of ordered.filter((each) => each !== run.worker)) {
    steps.push({
      piece: 'servers',
      does: `Take the ${run.candidate} tag off ${run.services[unit]}`,
      call: `gcloud run services update-traffic ${run.services[unit]} --remove-tags=${run.candidate} ${where(run)}`,
      act: planOnly('Cloud Run'),
    });
  }
  for (const unit of ordered) {
    const service = run.services[unit]!;
    steps.push({
      piece: 'servers',
      does: `Move all of ${service}'s traffic to ${revisions[service]}${unit === run.worker ? ', the worker first' : ''}`,
      call: `gcloud run services update-traffic ${service} --to-revisions=${revisions[service]}=100 ${where(run)}`,
      act: planOnly('Cloud Run'),
    });
  }
  return { steps, refusals, revisions };
}

export function rollbackServerSteps(
  ring: Ring,
  target: Target,
  revisions: Readonly<Record<string, string>> | null,
  back: string,
): { steps: Step[]; refusals: Refusal[] } {
  const run = cloudRunOf(target);
  const units = Object.keys(run.services);
  const ordered = [
    ...units.filter((unit) => unit === run.worker),
    ...units.filter((unit) => unit !== run.worker),
  ];
  if (revisions === null) {
    return {
      steps: [],
      refusals: [
        {
          gate: 'servers',
          says: `${back}'s Deployment in ${ring.name} recorded no revisions to move traffic back to.`,
        },
      ],
    };
  }
  const steps: Step[] = ordered.flatMap((unit) => {
    const service = run.services[unit]!;
    const revision = revisions[service];
    if (revision === undefined) return [];
    return [
      {
        piece: 'servers',
        does: `Move all of ${service}'s traffic back to ${revision}, ${back}'s revision${unit === run.worker ? ', the worker first' : ''}`,
        call: `gcloud run services update-traffic ${service} --to-revisions=${revision}=100 ${where(run)}`,
        act: planOnly('Cloud Run'),
      },
    ];
  });
  return { steps, refusals: [] };
}

export function databaseSteps(
  target: Target,
  ringName: string,
  names: readonly string[],
  when: 'before' | 'after',
): Step[] {
  if (names.length === 0) return [];
  const apply = String(target.options.apply);
  return [
    {
      piece: 'database',
      does:
        when === 'before'
          ? `Apply ${names.length} expanding ${names.length === 1 ? 'migration' : 'migrations'} to ${ringName}'s database, before its servers move`
          : `Apply ${names.length} contracting ${names.length === 1 ? 'migration' : 'migrations'} to ${ringName}'s database, once its servers moved`,
      shell: fill(apply, { names: names.map(quote).join(' ') }),
      act: planOnly('The postgres target'),
    },
  ];
}

export function environmentSteps(target: Target, ringName: string, names: readonly string[]): Step[] {
  if (names.length === 0 || typeof target.options.environment !== 'string') return [];
  return [
    {
      piece: 'database',
      does: `Apply ${names.length} of ${ringName}'s own environment ${names.length === 1 ? 'migration' : 'migrations'} from ${target.options.environment}, after the application's`,
      shell: fill(String(target.options.apply), { names: names.map(quote).join(' ') }),
      act: planOnly('The postgres target'),
    },
  ];
}
