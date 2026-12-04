import type { JsonObject } from '../json.ts';

export interface Asset {
  readonly name: string;
  readonly size: number;
}

export interface Release {
  readonly tag: string;
  readonly draft: boolean;
  readonly prerelease: boolean;
  readonly createdAt: string;
  readonly publishedAt: string | null;
  readonly assets: readonly Asset[];
}

export type DeploymentState =
  'pending' | 'queued' | 'in_progress' | 'success' | 'failure' | 'error' | 'inactive';

export interface Deployment {
  readonly id: string;
  readonly environment: string;
  readonly ref: string;
  readonly task: string;
  readonly payload: JsonObject;
  readonly createdAt: string;
  readonly creator: string | null;
  readonly state: DeploymentState;
}

export interface NewDeployment {
  readonly environment: string;
  readonly ref: string;
  readonly task: string;
  readonly payload: JsonObject;
  readonly description: string;
  readonly production: boolean;
}

export interface NewRelease {
  readonly tag: string;
  readonly notes: string;
  readonly files: readonly string[];
  readonly latest: boolean;
  readonly draft: boolean;
}

export interface RecordStore {
  readonly where: string;
  releases(): readonly Release[];
  latestRelease(): Release | null;
  release(tag: string): Release | null;
  createRelease(release: NewRelease): Release;
  asset(tag: string, name: string): string | null;
  download(tag: string, name: string, folder: string): string | null;
  deployments(environment: string): readonly Deployment[];
  createDeployment(deployment: NewDeployment): Deployment;
  setDeploymentState(id: string, state: DeploymentState, description: string): void;
}

export const isLive = (deployment: Deployment): boolean => deployment.state === 'success';
