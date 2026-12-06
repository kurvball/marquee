import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { problemsOf, validatorFor } from '../config/schema.ts';
import { MarqueeError } from '../errors.ts';
import { parseJson, printed } from '../json.ts';
import type {
  Deployment,
  DeploymentState,
  NewDeployment,
  NewCheckRun,
  NewPullRequest,
  NewRelease,
  PullRequest,
  RecordStore,
  Release,
} from './types.ts';

interface Stored {
  v: 1;
  repository?: string;
  releases: Release[];
  deployments: Deployment[];
  pulls?: PullRequest[];
  reports?: { pr: number; body: string }[];
  checks?: (NewCheckRun & { id: number })[];
}

export const EMPTY_RECORD = '{ "v": 1, "releases": [], "deployments": [] }';

const newestFirst = (a: Deployment, b: Deployment): number =>
  b.createdAt.localeCompare(a.createdAt) || Number(b.id) - Number(a.id);

export class FileRecord implements RecordStore {
  readonly where: string;
  readonly path: string;
  private readonly now: () => Date;
  private data: Stored;

  constructor(path: string, now: () => Date = () => new Date()) {
    this.path = path;
    this.where = `the file record ${path}`;
    this.now = now;
    this.data = FileRecord.read(path);
  }

  private static read(path: string): Stored {
    if (!existsSync(path)) {
      throw new MarqueeError('record', `There is no record at ${path}. Start one with ${EMPTY_RECORD}.`);
    }
    if (statSync(path).isDirectory())
      throw new MarqueeError('record', `${path} is a folder; a file record is one JSON file.`);
    const parsed = parseJson(readFileSync(path, 'utf8'));
    if (!parsed.ok) throw new MarqueeError('record', `${path} isn't JSON: ${parsed.why}`);
    const validate = validatorFor('record');
    if (!validate(parsed.value)) {
      const problems = problemsOf(validate.errors);
      const shown = problems.slice(0, 6);
      const more = problems.length > shown.length ? [`- and ${problems.length - shown.length} more.`] : [];
      throw new MarqueeError(
        'record',
        [`${path} isn't a Marquee file record:`, ...shown.map((problem) => `- ${problem}`), ...more].join(
          '\n',
        ),
      );
    }
    return parsed.value as Stored;
  }

  private save(): void {
    writeFileSync(this.path, printed(this.data));
  }

  releases(): readonly Release[] {
    return [...this.data.releases].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  latestRelease(): Release | null {
    return this.releases().find((release) => !release.draft && !release.prerelease) ?? null;
  }

  release(tag: string): Release | null {
    return this.data.releases.find((release) => release.tag === tag) ?? null;
  }

  private assets(tag: string): string {
    return join(`${this.path}.assets`, tag);
  }

  createRelease(release: NewRelease): Release {
    if (this.release(release.tag))
      throw new MarqueeError('failed', `The file record already holds a Release ${release.tag}.`);
    const folder = this.assets(release.tag);
    mkdirSync(folder, { recursive: true });
    for (const file of release.files) copyFileSync(file, join(folder, basename(file)));
    writeFileSync(join(folder, '.notes.md'), `${release.notes}\n`);
    const at = this.now().toISOString();
    const made: Release = {
      tag: release.tag,
      draft: release.draft,
      prerelease: false,
      createdAt: at,
      publishedAt: release.draft ? null : at,
      assets: release.files.map((file) => ({ name: basename(file), size: statSync(file).size })),
    };
    this.data.releases.push(made);
    this.save();
    return made;
  }

  publishRelease(tag: string, _latest: boolean): void {
    const at = this.now().toISOString();
    this.data.releases = this.data.releases.map((release) =>
      release.tag === tag ? { ...release, draft: false, publishedAt: release.publishedAt ?? at } : release,
    );
    this.save();
  }

  asset(tag: string, name: string): string | null {
    const file = join(this.assets(tag), name);
    return existsSync(file) ? readFileSync(file, 'utf8') : null;
  }

  download(tag: string, name: string, folder: string): string | null {
    const file = join(this.assets(tag), name);
    if (!existsSync(file)) return null;
    mkdirSync(folder, { recursive: true });
    copyFileSync(file, join(folder, name));
    return join(folder, name);
  }

  pullRequest(number: number): PullRequest | null {
    return (this.data.pulls ?? []).find((pull) => pull.number === number) ?? null;
  }

  pullRequestFrom(head: string, base: string): PullRequest | null {
    return (
      (this.data.pulls ?? []).find(
        (pull) => pull.head === head && pull.base === base && pull.state === 'open',
      ) ?? null
    );
  }

  reportOn(pr: number, body: string): string {
    const reports = this.data.reports ?? [];
    const found = reports.findIndex((each) => each.pr === pr);
    this.data.reports =
      found === -1
        ? [...reports, { pr, body }]
        : reports.map((each, i) => (i === found ? { pr, body } : each));
    this.save();
    return found === -1 ? `a report on #${pr}` : `the report on #${pr}, updated`;
  }

  checkRun(run: NewCheckRun): string {
    const checks = this.data.checks ?? [];
    const id = checks.length + 1;
    this.data.checks = [...checks, { id, ...run, annotations: [...run.annotations] }];
    this.save();
    return `check run ${id}`;
  }

  openPullRequest(pull: NewPullRequest): number {
    const pulls = this.data.pulls ?? [];
    const number = pulls.reduce((top, each) => Math.max(top, each.number), 0) + 1;
    this.data.pulls = [
      ...pulls,
      {
        number,
        title: pull.title,
        state: 'open',
        base: pull.base,
        head: pull.head,
        mergeCommit: null,
        labels: [],
      },
    ];
    this.save();
    return number;
  }

  editPullRequest(number: number, pull: { readonly title: string; readonly body: string }): void {
    this.data.pulls = (this.data.pulls ?? []).map((each) =>
      each.number === number ? { ...each, title: pull.title } : each,
    );
    this.save();
  }

  notes(tag: string): string | null {
    return this.asset(tag, '.notes.md');
  }

  deployments(environment: string): readonly Deployment[] {
    return this.data.deployments
      .filter((deployment) => deployment.environment === environment)
      .sort(newestFirst);
  }

  createDeployment(deployment: NewDeployment): Deployment {
    const id = String(
      this.data.deployments.reduce((top, each) => Math.max(top, Number(each.id) || 0), 0) + 1,
    );
    const made: Deployment = {
      id,
      environment: deployment.environment,
      ref: deployment.ref,
      task: deployment.task,
      payload: deployment.payload,
      createdAt: this.now().toISOString(),
      creator: null,
      state: 'pending',
    };
    this.data.deployments.push(made);
    this.save();
    return made;
  }

  setDeploymentState(id: string, state: DeploymentState, _description: string, url?: string): void {
    const found = this.data.deployments.find((deployment) => deployment.id === id);
    if (!found) throw new MarqueeError('failed', `The file record holds no Deployment ${id}.`);
    this.data.deployments = this.data.deployments.map((deployment) => {
      if (deployment.id === id) return { ...deployment, state, ...(url !== undefined && { url }) };
      if (
        state === 'success' &&
        deployment.environment === found.environment &&
        deployment.state === 'success'
      )
        return { ...deployment, state: 'inactive' };
      return deployment;
    });
    this.save();
  }
}
