import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { problemsOf, validatorFor } from '../config/schema.ts';
import { MarqueeError } from '../errors.ts';
import { parseJson, printed } from '../json.ts';
import type { Deployment, DeploymentState, NewDeployment, RecordStore, Release } from './types.ts';

interface Stored {
  v: 1;
  repository?: string;
  releases: Release[];
  deployments: Deployment[];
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

  setDeploymentState(id: string, state: DeploymentState, _description: string): void {
    const found = this.data.deployments.find((deployment) => deployment.id === id);
    if (!found) throw new MarqueeError('failed', `The file record holds no Deployment ${id}.`);
    this.data.deployments = this.data.deployments.map((deployment) => {
      if (deployment.id === id) return { ...deployment, state };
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
