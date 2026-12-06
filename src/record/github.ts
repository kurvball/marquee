import { MarqueeError } from '../errors.ts';
import { isObject, type JsonObject, parseJson } from '../json.ts';
import type { Runner } from '../shell.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  Asset,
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

interface ApiPull {
  number: number;
  title: string;
  state: string;
  merged_at: string | null;
  merge_commit_sha: string | null;
  base: { ref: string };
  head: { ref: string };
  labels?: { name: string }[];
}

interface ApiStatus {
  state: DeploymentState;
  environment_url?: string;
}

const subjectOf = (message: string | undefined): string =>
  (message ?? '')
    .split(/\n\s*\n/)[0]!
    .replace(/\s*\n\s*/g, ' ')
    .trim();

const pullOf = (found: ApiPull): PullRequest => ({
  number: found.number,
  title: found.title,
  state: found.merged_at ? 'merged' : found.state === 'open' ? 'open' : 'closed',
  base: found.base.ref,
  head: found.head.ref,
  mergeCommit: found.merged_at ? found.merge_commit_sha : null,
  labels: (found.labels ?? []).map((label) => label.name),
});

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
  private readonly found = new Map<string, readonly Deployment[]>();

  constructor(repository: string, run: Runner) {
    this.repository = repository;
    this.where = `${repository} on GitHub`;
    this.run = run;
  }

  private api(path: string, options: { method?: string; body?: unknown; missing?: 'none' } = {}): unknown {
    const method = options.method ?? 'GET';
    const args = ['api', '-H', 'Accept: application/vnd.github+json', '-X', method, path];
    const body = options.body;
    const ran = this.run('gh', body === undefined ? args : [...args, '--input', '-'], {
      input: body === undefined ? undefined : JSON.stringify(body),
    });
    if (ran.status === 127) {
      throw new MarqueeError(
        'record',
        "gh isn't installed: Marquee reads GitHub through the GitHub CLI. Install it and run `gh auth login`, or use --record file:<path>.",
      );
    }
    if (ran.status !== 0) {
      const said = ran.stderr.trim() || ran.stdout.trim();
      if (/HTTP 404/.test(said) && options.missing === 'none') return null;
      const code = method === 'GET' ? 'record' : 'failed';
      const hint = /HTTP (401|403|404)/.test(said)
        ? ` Check that ${this.repository} is the repository's name, and that \`gh auth status\` shows access to it.`
        : '';
      throw new MarqueeError(code, `gh api ${method} ${path} failed: ${said}.${hint}`);
    }
    const parsed = parseJson(ran.stdout);
    if (!parsed.ok) throw new MarqueeError('record', `gh api ${path} answered no JSON: ${parsed.why}`);
    return parsed.value;
  }

  releases(): readonly Release[] {
    const found = this.api(`repos/${this.repository}/releases?per_page=100`);
    return Array.isArray(found) ? (found as ApiRelease[]).map(releaseOf) : [];
  }

  latestRelease(): Release | null {
    const found = this.api(`repos/${this.repository}/releases/latest`, { missing: 'none' });
    return found === null ? null : releaseOf(found as ApiRelease);
  }

  release(tag: string): Release | null {
    const found = this.api(`repos/${this.repository}/releases/tags/${encodeURIComponent(tag)}`, {
      missing: 'none',
    });
    if (found !== null) return releaseOf(found as ApiRelease);
    return this.releases().find((release) => release.draft && release.tag === tag) ?? null;
  }

  private gh(args: readonly string[], what: string): string {
    const ran = this.run('gh', args);
    if (ran.status !== 0)
      throw new MarqueeError('failed', `${what} failed: ${(ran.stderr || ran.stdout).trim()}`);
    return ran.stdout;
  }

  createRelease(release: NewRelease): Release {
    const work = mkdtempSync(join(tmpdir(), 'marquee-notes-'));
    try {
      const notes = join(work, 'notes.md');
      writeFileSync(notes, `${release.notes}\n`);
      this.gh(
        [
          'release',
          'create',
          release.tag,
          ...release.files,
          '--repo',
          this.repository,
          '--title',
          release.tag,
          '--notes-file',
          notes,
          '--verify-tag',
          `--latest=${release.latest}`,
          ...(release.draft ? ['--draft'] : []),
        ],
        `gh release create ${release.tag}`,
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    const made = this.release(release.tag);
    if (!made) throw new MarqueeError('failed', `GitHub shows no Release ${release.tag} after creating it.`);
    return made;
  }

  publishRelease(tag: string, latest: boolean): void {
    this.gh(
      ['release', 'edit', tag, '--repo', this.repository, '--draft=false', `--latest=${latest}`],
      `gh release edit ${tag}`,
    );
  }

  asset(tag: string, name: string): string | null {
    const ran = this.run('gh', [
      'release',
      'download',
      tag,
      '--repo',
      this.repository,
      '--pattern',
      name,
      '--output',
      '-',
    ]);
    return ran.status === 0 ? ran.stdout : null;
  }

  download(tag: string, name: string, folder: string): string | null {
    const ran = this.run('gh', [
      'release',
      'download',
      tag,
      '--repo',
      this.repository,
      '--pattern',
      name,
      '--dir',
      folder,
      '--clobber',
    ]);
    return ran.status === 0 ? join(folder, name) : null;
  }

  pullRequest(number: number): PullRequest | null {
    const found = this.api(`repos/${this.repository}/pulls/${number}`, { missing: 'none' }) as ApiPull | null;
    if (found === null) return null;
    if (!found.merged_at) return pullOf(found);
    const commits: string[] = [];
    for (let page = 1; page <= 3; page += 1) {
      const listed = this.api(`repos/${this.repository}/pulls/${number}/commits?per_page=100&page=${page}`);
      if (!Array.isArray(listed)) break;
      commits.push(
        ...listed.map((each) => subjectOf((each as { commit?: { message?: string } }).commit?.message)),
      );
      if (listed.length < 100) break;
    }
    return { ...pullOf(found), commits };
  }

  pullRequestFrom(head: string, base: string): PullRequest | null {
    const owner = this.repository.split('/')[0]!;
    const query = `head=${encodeURIComponent(`${owner}:${head}`)}&base=${encodeURIComponent(base)}&state=open`;
    const found = this.api(`repos/${this.repository}/pulls?${query}`);
    const first = Array.isArray(found) ? (found[0] as ApiPull | undefined) : undefined;
    return first ? pullOf(first) : null;
  }

  editPullRequest(number: number, pull: { readonly title: string; readonly body: string }): void {
    this.api(`repos/${this.repository}/pulls/${number}`, { method: 'PATCH', body: pull });
  }

  reportOn(pr: number, body: string, marker: string): string {
    for (let page = 1; page <= 5; page += 1) {
      const listed = this.api(`repos/${this.repository}/issues/${pr}/comments?per_page=100&page=${page}`);
      if (!Array.isArray(listed)) break;
      const mine = listed.find(
        (each) => isObject(each) && typeof each.body === 'string' && each.body.includes(marker),
      ) as { id: number } | undefined;
      if (mine) {
        this.api(`repos/${this.repository}/issues/comments/${mine.id}`, { method: 'PATCH', body: { body } });
        return `updated comment ${mine.id}`;
      }
      if (listed.length < 100) break;
    }
    const made = this.api(`repos/${this.repository}/issues/${pr}/comments`, {
      method: 'POST',
      body: { body },
    }) as {
      id?: number;
    } | null;
    return `comment ${made?.id ?? '?'}`;
  }

  checkRun(run: NewCheckRun): string {
    const output = (annotations: readonly JsonObject[]) => ({
      title: run.title,
      summary: run.summary.slice(0, 65_000),
      annotations,
    });
    const made = this.api(`repos/${this.repository}/check-runs`, {
      method: 'POST',
      body: {
        name: run.name,
        head_sha: run.sha,
        status: 'completed',
        conclusion: run.ok ? 'success' : 'failure',
        output: output(run.annotations.slice(0, 50)),
      },
    }) as { id?: number; html_url?: string } | null;
    const id = made?.id;
    const later = id === undefined ? [] : run.annotations.slice(50);
    for (let at = 0; at < later.length; at += 50) {
      this.api(`repos/${this.repository}/check-runs/${id}`, {
        method: 'PATCH',
        body: { output: output(later.slice(at, at + 50)) },
      });
    }
    return made?.html_url ?? `check run ${made?.id ?? '?'}`;
  }

  openPullRequest(pull: NewPullRequest): number {
    const made = this.api(`repos/${this.repository}/pulls`, { method: 'POST', body: pull }) as {
      number?: number;
    } | null;
    if (!made || typeof made.number !== 'number')
      throw new MarqueeError('failed', `GitHub opened no pull request from ${pull.head}.`);
    return made.number;
  }

  private statusOf(id: number): { state: DeploymentState; url?: string } {
    const statuses = this.api(`repos/${this.repository}/deployments/${id}/statuses?per_page=1`);
    const latest = Array.isArray(statuses) ? (statuses[0] as ApiStatus | undefined) : undefined;
    if (!latest || !STATES.includes(latest.state)) return { state: 'pending' };
    return { state: latest.state, ...(latest.environment_url ? { url: latest.environment_url } : {}) };
  }

  deployments(environment: string): readonly Deployment[] {
    const cached = this.found.get(environment);
    if (cached) return cached;
    const query = `environment=${encodeURIComponent(environment)}&per_page=30`;
    const found = this.api(`repos/${this.repository}/deployments?${query}`);
    const list = (Array.isArray(found) ? (found as ApiDeployment[]) : []).map((api) => {
      let status: { state: DeploymentState; url?: string } | undefined;
      const latest = () => (status ??= this.statusOf(api.id));
      const deployment = {
        id: String(api.id),
        environment: api.environment,
        ref: api.ref,
        task: api.task,
        payload: payloadOf(api.payload),
        createdAt: api.created_at,
        creator: api.creator?.login ?? null,
      };
      return Object.defineProperties(deployment, {
        state: { enumerable: true, get: () => latest().state },
        url: { enumerable: true, get: () => latest().url },
      }) as Deployment;
    });
    this.found.set(environment, list);
    return list;
  }

  createDeployment(deployment: NewDeployment): Deployment {
    this.found.delete(deployment.environment);
    const made = this.api(`repos/${this.repository}/deployments`, {
      method: 'POST',
      body: {
        ref: deployment.ref,
        task: deployment.task,
        environment: deployment.environment,
        payload: deployment.payload,
        description: deployment.description,
        auto_merge: false,
        required_contexts: [],
        production_environment: deployment.production,
        transient_environment: false,
      },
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

  setDeploymentState(id: string, state: DeploymentState, description: string, url?: string): void {
    this.found.clear();
    this.api(`repos/${this.repository}/deployments/${id}/statuses`, {
      method: 'POST',
      body: { state, description, auto_inactive: true, ...(url !== undefined && { environment_url: url }) },
    });
  }
}
