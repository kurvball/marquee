import { MarqueeError } from '../errors.ts';
import { isObject, type JsonObject, parseJson } from '../json.ts';
import type { Runner } from '../shell.ts';
import type { Asset, Deployment, DeploymentState, NewDeployment, RecordStore, Release } from './types.ts';

interface ApiRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  created_at: string;
  published_at: string | null;
  assets?: { name: string; size: number }[];
}

interface ApiDeployment {
  id: number;
  environment: string;
  ref: string;
  task: string;
  payload: unknown;
  created_at: string;
  creator: { login: string } | null;
}

interface ApiStatus {
  state: DeploymentState;
}

const STATES: readonly DeploymentState[] = [
  'pending',
  'queued',
  'in_progress',
  'success',
  'failure',
  'error',
  'inactive',
];

const releaseOf = (api: ApiRelease): Release => ({
  tag: api.tag_name,
  draft: api.draft,
  prerelease: api.prerelease,
  createdAt: api.created_at,
  publishedAt: api.published_at,
  assets: (api.assets ?? []).map((asset): Asset => ({ name: asset.name, size: asset.size })),
});

const payloadOf = (value: unknown): JsonObject => {
  if (isObject(value)) return value as JsonObject;
  if (typeof value === 'string' && value !== '') {
    const parsed = parseJson(value);
    if (parsed.ok && isObject(parsed.value)) return parsed.value as JsonObject;
  }
  return {};
};

export class GitHubRecord implements RecordStore {
  readonly where: string;
  readonly repository: string;
  private readonly run: Runner;

  constructor(repository: string, run: Runner) {
    this.repository = repository;
    this.where = `${repository} on GitHub`;
    this.run = run;
  }

  private api(path: string, method = 'GET', body?: unknown): unknown {
    const args = ['api', '-H', 'Accept: application/vnd.github+json', '-X', method, path];
    const ran = this.run('gh', body === undefined ? args : [...args, '--input', '-'], {
      input: body === undefined ? undefined : JSON.stringify(body),
    });
    if (ran.status !== 0) {
      if (/HTTP 404/.test(ran.stderr)) return null;
      throw new MarqueeError(
        'failed',
        `gh api ${method} ${path} failed: ${ran.stderr.trim() || ran.stdout.trim()}`,
      );
    }
    const parsed = parseJson(ran.stdout);
    if (!parsed.ok) throw new MarqueeError('failed', `gh api ${path} answered no JSON: ${parsed.why}`);
    return parsed.value;
  }

  releases(): readonly Release[] {
    const found = this.api(`repos/${this.repository}/releases?per_page=100`);
    return Array.isArray(found) ? (found as ApiRelease[]).map(releaseOf) : [];
  }

  latestRelease(): Release | null {
    const found = this.api(`repos/${this.repository}/releases/latest`);
    return found === null ? null : releaseOf(found as ApiRelease);
  }

  private stateOf(id: number): DeploymentState {
    const statuses = this.api(`repos/${this.repository}/deployments/${id}/statuses?per_page=1`);
    const latest = Array.isArray(statuses) ? (statuses[0] as ApiStatus | undefined) : undefined;
    return latest && STATES.includes(latest.state) ? latest.state : 'pending';
  }

  deployments(environment: string): readonly Deployment[] {
    const query = `environment=${encodeURIComponent(environment)}&per_page=30`;
    const found = this.api(`repos/${this.repository}/deployments?${query}`);
    if (!Array.isArray(found)) return [];
    return (found as ApiDeployment[]).map((api) => ({
      id: String(api.id),
      environment: api.environment,
      ref: api.ref,
      task: api.task,
      payload: payloadOf(api.payload),
      createdAt: api.created_at,
      creator: api.creator?.login ?? null,
      state: this.stateOf(api.id),
    }));
  }

  createDeployment(deployment: NewDeployment): Deployment {
    const made = this.api(`repos/${this.repository}/deployments`, 'POST', {
      ref: deployment.ref,
      task: deployment.task,
      environment: deployment.environment,
      payload: deployment.payload,
      description: deployment.description,
      auto_merge: false,
      required_contexts: [],
      production_environment: deployment.production,
      transient_environment: false,
    }) as ApiDeployment | null;
    if (!made || typeof made.id !== 'number') {
      throw new MarqueeError(
        'failed',
        `GitHub made no Deployment for ${deployment.ref} in ${deployment.environment}.`,
      );
    }
    return {
      id: String(made.id),
      environment: deployment.environment,
      ref: deployment.ref,
      task: deployment.task,
      payload: deployment.payload,
      createdAt: made.created_at,
      creator: made.creator?.login ?? null,
      state: 'pending',
    };
  }

  setDeploymentState(id: string, state: DeploymentState, description: string): void {
    this.api(`repos/${this.repository}/deployments/${id}/statuses`, 'POST', {
      state,
      description,
      auto_inactive: true,
    });
  }
}
