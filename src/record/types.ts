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
  readonly url?: string;
}

export interface NewDeployment {
  readonly environment: string;
  readonly ref: string;
  readonly task: string;
  readonly payload: JsonObject;
  readonly description: string;
  readonly production: boolean;
  readonly transient?: boolean;
}

export interface NewRelease {
  readonly tag: string;
  readonly notes: string;
  readonly files: readonly string[];
  readonly latest: boolean;
  readonly draft: boolean;
}

export interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly state: 'open' | 'closed' | 'merged';
  readonly base: string;
  readonly head: string;
  readonly mergeCommit: string | null;
  readonly labels: readonly string[];
  readonly commits?: readonly string[];
}

export interface NewPullRequest {
  readonly base: string;
  readonly head: string;
  readonly title: string;
  readonly body: string;
}

export interface NewCheckRun {
  readonly name: string;
  readonly sha: string;
  readonly ok: boolean;
  readonly title: string;
  readonly summary: string;
  readonly annotations: readonly JsonObject[];
}

export interface RecordStore {
  readonly where: string;
  releases(): readonly Release[];
  latestRelease(): Release | null;
  release(tag: string): Release | null;
  createRelease(release: NewRelease): Release;
  publishRelease(tag: string, latest: boolean): void;
  asset(tag: string, name: string): string | null;
  download(tag: string, name: string, folder: string): string | null;
  pullRequest(number: number): PullRequest | null;
  pullRequestFrom(head: string, base: string): PullRequest | null;
  openPullRequest(pull: NewPullRequest): number;
  reportOn(pr: number, body: string, marker: string): string;
  checkRun(run: NewCheckRun): string;
  editPullRequest(number: number, pull: { readonly title: string; readonly body: string }): void;
  deployments(environment: string): readonly Deployment[];
  createDeployment(deployment: NewDeployment): Deployment;
  setDeploymentState(id: string, state: DeploymentState, description: string, url?: string): void;
}

export const isLive = (deployment: Deployment): boolean => deployment.state === 'success';
