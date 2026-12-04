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
  readonly url: string | null;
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
    url: typeof options.url === 'string' ? options.url.replace(/^https?:\/\//, '').replace(/\/+$/, '') : null,
  };
}

const where = (run: CloudRun): string => `--project=${run.project} --region=${run.region}`;

export interface ServerPlan {
  readonly steps: Step[];
  readonly refusals: Refusal[];
  readonly revisions: Record<string, string>;
}

export interface Deploying {
  readonly tag: string;
  readonly suffix: string;
  readonly input: { readonly path: string; readonly commit: string } | null;
  readonly deployed: ReadonlySet<string>;
}

const PLANNED: ReadonlySet<string> = new Set(['servers', 'database']);

export function planModeRefusals(steps: readonly Step[], acting: boolean): Refusal[] {
  if (!acting) return [];
  const pieces = [
    ...new Set(
      steps
        .filter((step) => PLANNED.has(step.piece) || step.note?.includes(PLAN_MODE))
        .map((step) => step.piece),
    ),
  ];
  return pieces.length === 0
    ? []
    : [
        {
          gate: 'plan-mode',
          says: `This plan moves ${pieces.join(' and ')}, which Marquee only plans in this version: run it without --yes to read the plan, and carry it out by hand.`,
        },
      ];
}

export function serverSteps(
  ring: Ring,
  target: Target,
  images: readonly Image[],
  deploying: Deploying,
): ServerPlan {
  const { tag, suffix, input, deployed } = deploying;
  const run = cloudRunOf(target);
  const units = Object.keys(run.services);
  const refusals: Refusal[] = units
    .filter((unit) => !images.some((image) => image.unit === unit))
    .map((unit) => ({
      gate: 'release',
      says: `The manifest holds no image for ${unit}, which ${target.name} runs.`,
    }));
  for (const unit of units) {
    const name = `${run.services[unit]}-${suffix}`;
    if (name.length > 63 || !/^[a-z]/.test(name))
      refusals.push({
        gate: 'servers',
        says: `${name} isn't a revision name Cloud Run takes: it starts with a letter and holds at most 63 characters.`,
      });
  }
  const ordered = [
    ...units.filter((unit) => unit === run.worker),
    ...units.filter((unit) => unit !== run.worker),
  ];
  const revisions = Object.fromEntries(
    ordered.map((unit) => [run.services[unit]!, `${run.services[unit]}-${suffix}`]),
  );
  const named = input ? `, named after ${input.path} at ${input.commit.slice(0, 7)}` : '';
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
    const revision = `${service}-${suffix}`;
    const image = images.find((each) => each.unit === unit);
    const candidate = unit === run.worker ? '' : ` --tag=${run.candidate}`;
    if (deployed.has(revision)) {
      steps.push({
        piece: 'servers',
        does: `Keep ${revision}, which an earlier promotion deployed${candidate ? `, and tag it ${run.candidate}` : ''}`,
        ...(candidate
          ? {
              call: `gcloud run services update-traffic ${service} --update-tags=${run.candidate}=${revision} ${where(run)}`,
            }
          : { note: `${revision} serves as it is.` }),
        act: planOnly('Cloud Run'),
      });
      continue;
    }
    steps.push({
      piece: 'servers',
      does: `Deploy ${service} from ${unit}'s image${image && image.from !== tag ? ` (built at ${image.from})` : ''} as a revision with no traffic${candidate ? `, tagged ${run.candidate}` : ''}${named}`,
      call: `gcloud run deploy ${service} --image=${image?.ref ?? '<image>'} --no-traffic --revision-suffix=${suffix}${candidate} ${where(run)}`,
      ...(input
        ? {
            note: `Its settings are the project's own deploy flags, from ${input.path} at ${input.commit.slice(0, 12)}; Marquee names the revision after that commit.`,
          }
        : {}),
      act: planOnly('Cloud Run'),
    });
  }
  const front = ordered.find((unit) => unit !== run.worker);
  if (run.smoke !== null && front !== undefined) {
    const url = `https://${run.candidate}---${run.url ?? `<${run.services[front]}'s run.app host>`}/`;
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
  const missing = ordered
    .map((unit) => run.services[unit]!)
    .filter((service) => revisions === null || revisions[service] === undefined);
  if (missing.length > 0) {
    return {
      steps: [],
      refusals: missing.map((service) => ({
        gate: 'servers',
        says: `${back}'s Deployment in ${ring.name} recorded no revision of ${service}, so its traffic has nowhere to go back to.`,
      })),
    };
  }
  const steps: Step[] = ordered.map((unit) => {
    const service = run.services[unit]!;
    const revision = revisions![service]!;
    return {
      piece: 'servers',
      does: `Move all of ${service}'s traffic back to ${revision}, ${back}'s revision${unit === run.worker ? ', the worker first' : ''}`,
      call: `gcloud run services update-traffic ${service} --to-revisions=${revision}=100 ${where(run)}`,
      act: planOnly('Cloud Run'),
    };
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
