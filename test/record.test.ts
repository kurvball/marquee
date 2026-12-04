import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileRecord } from '../src/record/file.ts';
import { GitHubRecord } from '../src/record/github.ts';
import type { Ran, Runner } from '../src/shell.ts';

const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));

const fresh = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'marquee-record-'));
  folders.push(folder);
  return join(folder, 'record.json');
};

const started = (): string => {
  const path = fresh();
  writeFileSync(path, '{ "v": 1, "releases": [], "deployments": [] }');
  return path;
};

describe('the file record', () => {
  it('records Deployments, newest first, and makes the older live one inactive', () => {
    let clock = Date.parse('2026-12-01T00:00:00Z');
    const record = new FileRecord(started(), () => new Date((clock += 60_000)));
    const first = record.createDeployment({
      environment: 'production',
      ref: 'v1.0.0',
      task: 'marquee:promote',
      payload: {},
      description: 'x',
      production: true,
    });
    record.setDeploymentState(first.id, 'success', 'done');
    const second = record.createDeployment({
      environment: 'production',
      ref: 'v1.1.0',
      task: 'marquee:promote',
      payload: { line: 'main' },
      description: 'x',
      production: true,
    });
    expect(record.deployments('production').map((each) => [each.ref, each.state])).toEqual([
      ['v1.1.0', 'pending'],
      ['v1.0.0', 'success'],
    ]);
    record.setDeploymentState(second.id, 'success', 'done');
    expect(record.deployments('production').map((each) => [each.ref, each.state])).toEqual([
      ['v1.1.0', 'success'],
      ['v1.0.0', 'inactive'],
    ]);
    expect(record.deployments('staging')).toEqual([]);
  });

  it('keeps what it records in its file', () => {
    const path = started();
    new FileRecord(path).createDeployment({
      environment: 'production',
      ref: 'v1.0.0',
      task: 't',
      payload: {},
      description: 'x',
      production: true,
    });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
      v: 1,
      deployments: [{ ref: 'v1.0.0', state: 'pending' }],
    });
    expect(new FileRecord(path).deployments('production')).toHaveLength(1);
  });

  it('takes the newest published Release as the latest', () => {
    const path = fresh();
    writeFileSync(
      path,
      JSON.stringify({
        v: 1,
        deployments: [],
        releases: [
          {
            tag: 'v1.1.0',
            draft: true,
            prerelease: false,
            createdAt: '2026-12-03T00:00:00Z',
            publishedAt: null,
            assets: [],
          },
          {
            tag: 'v1.0.0',
            draft: false,
            prerelease: false,
            createdAt: '2026-12-01T00:00:00Z',
            publishedAt: '2026-12-01T00:00:00Z',
            assets: [],
          },
        ],
      }),
    );
    expect(new FileRecord(path).latestRelease()?.tag).toBe('v1.0.0');
  });

  it('refuses a record that is missing, a folder, not JSON, or not a record', () => {
    const path = fresh();
    expect(() => new FileRecord(path)).toThrow(/There is no record at .*record.json. Start one with/);
    expect(() => new FileRecord(dirname(path))).toThrow('is a folder; a file record is one JSON file.');
    writeFileSync(path, '{');
    expect(() => new FileRecord(path)).toThrow(/isn't JSON/);
    writeFileSync(path, '{"v": 1, "releases": "x", "deployments": [{"id": "1"}]}');
    expect(() => new FileRecord(path)).toThrow(
      /isn't a Marquee file record:\n- `releases` should be a list.\n- `deployments\[0\]` needs `environment`./,
    );
  });
});

function recorded(answers: Record<string, unknown>, calls: string[]): Runner {
  return (program, args, options): Ran => {
    const path = args[args.indexOf('-X') + 2]!;
    const method = args[args.indexOf('-X') + 1]!;
    calls.push(`${method} ${path}${options?.input ? ` ${options.input}` : ''}`);
    expect(program).toBe('gh');
    const answer = answers[`${method} ${path}`];
    if (answer === undefined) return { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
    return { status: 0, stdout: JSON.stringify(answer), stderr: '' };
  };
}

describe('the GitHub record', () => {
  it('reads Releases, and the latest as GitHub says', () => {
    const calls: string[] = [];
    const record = new GitHubRecord(
      'acme/lib',
      recorded(
        {
          'GET repos/acme/lib/releases?per_page=100': [
            {
              tag_name: 'v1.0.0',
              draft: false,
              prerelease: false,
              created_at: 'c',
              published_at: 'p',
              assets: [{ name: 'manifest.json', size: 9 }],
            },
          ],
        },
        calls,
      ),
    );
    expect(record.releases()).toEqual([
      {
        tag: 'v1.0.0',
        draft: false,
        prerelease: false,
        createdAt: 'c',
        publishedAt: 'p',
        assets: [{ name: 'manifest.json', size: 9 }],
      },
    ]);
    expect(record.latestRelease()).toBeNull();
    expect(record.where).toBe('acme/lib on GitHub');
  });

  it("reads each Deployment's newest status, and its payload as JSON", () => {
    const calls: string[] = [];
    const record = new GitHubRecord(
      'acme/lib',
      recorded(
        {
          'GET repos/acme/lib/deployments?environment=production%2Frelease-1.x&per_page=30': [
            {
              id: 7,
              environment: 'production/release-1.x',
              ref: 'v1.0.1',
              task: 'marquee:promote',
              payload: '{"line":"release/1.x"}',
              created_at: 'c',
              creator: { login: 'owner' },
            },
          ],
          'GET repos/acme/lib/deployments/7/statuses?per_page=1': [{ state: 'success' }],
        },
        calls,
      ),
    );
    expect(record.deployments('production/release-1.x')).toEqual([
      {
        id: '7',
        environment: 'production/release-1.x',
        ref: 'v1.0.1',
        task: 'marquee:promote',
        payload: { line: 'release/1.x' },
        createdAt: 'c',
        creator: 'owner',
        state: 'success',
      },
    ]);
  });

  it('creates a Deployment that merges nothing and waits on no check, then sets its state', () => {
    const calls: string[] = [];
    const record = new GitHubRecord(
      'acme/lib',
      recorded(
        {
          'POST repos/acme/lib/deployments': { id: 9, created_at: 'c', creator: { login: 'owner' } },
          'POST repos/acme/lib/deployments/9/statuses': { state: 'success' },
        },
        calls,
      ),
    );
    const made = record.createDeployment({
      environment: 'production',
      ref: 'v1.0.0',
      task: 'marquee:promote',
      payload: { release: 'v1.0.0' },
      description: 'v1.0.0 into production',
      production: true,
    });
    record.setDeploymentState(made.id, 'success', 'done');
    expect(calls).toEqual([
      'POST repos/acme/lib/deployments {"ref":"v1.0.0","task":"marquee:promote","environment":"production","payload":{"release":"v1.0.0"},"description":"v1.0.0 into production","auto_merge":false,"required_contexts":[],"production_environment":true,"transient_environment":false}',
      'POST repos/acme/lib/deployments/9/statuses {"state":"success","description":"done","auto_inactive":true}',
    ]);
  });

  it('says what failed when gh fails', () => {
    const record = new GitHubRecord('acme/lib', () => ({
      status: 1,
      stdout: '',
      stderr: 'gh: Bad credentials (HTTP 401)',
    }));
    expect(() => record.releases()).toThrow(
      'gh api GET repos/acme/lib/releases?per_page=100 failed: gh: Bad credentials (HTTP 401)',
    );
  });
});
