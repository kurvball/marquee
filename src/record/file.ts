import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { MarqueeError } from '../errors.ts';
import { isObject, parseJson, printed } from '../json.ts';
import type { Deployment, DeploymentState, NewDeployment, RecordStore, Release } from './types.ts';

interface Stored {
  v: 1;
  repository?: string;
  releases: Release[];
  deployments: Deployment[];
}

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
    this.data = existsSync(path) ? FileRecord.read(path) : { v: 1, releases: [], deployments: [] };
  }

  private static read(path: string): Stored {
    const parsed = parseJson(readFileSync(path, 'utf8'));
    if (!parsed.ok || !isObject(parsed.value) || parsed.value.v !== 1) {
      throw new MarqueeError(
        'config',
        `${path} isn't a Marquee file record: it needs {"v": 1, "releases": [], "deployments": []}.`,
      );
    }
    const value = parsed.value as Partial<Stored>;
    return {
      v: 1,
      repository: value.repository,
      releases: value.releases ?? [],
      deployments: value.deployments ?? [],
    };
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
    const id = String(this.data.deployments.reduce((top, each) => Math.max(top, Number(each.id)), 0) + 1);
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
