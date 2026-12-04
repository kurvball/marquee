import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { validatorFor } from '../src/config/schema.ts';
import { EMPTY, packageJson, repo, type Repo } from './helpers.ts';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const repos: Repo[] = [];
const servers: ChildProcessWithoutNullStreams[] = [];
afterEach(() => {
  servers.splice(0).forEach((each) => each.kill());
  repos.splice(0).forEach((each) => each.remove());
});

interface Reply {
  readonly id: number | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { code: number; message: string };
}

function client(dir: string) {
  const server = spawn(process.execPath, [CLI, 'mcp'], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_REPOSITORY: 'acme/lib' },
  });
  servers.push(server);
  let buffer = '';
  const lines: string[] = [];
  const waiting: (() => void)[] = [];
  server.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    const parts = buffer.split('\n');
    buffer = parts.pop() ?? '';
    lines.push(...parts.filter(Boolean));
    waiting.splice(0).forEach((wake) => wake());
  });
  let next = 1;
  const send = (text: string): void => {
    server.stdin.write(`${text}\n`);
  };
  const reply = async (id: number | null): Promise<Reply> => {
    for (;;) {
      const found = lines.map((line) => JSON.parse(line) as Reply).find((each) => each.id === id);
      if (found) return found;
      await new Promise<void>((wake) => waiting.push(wake));
    }
  };
  const request = (method: string, params: object = {}): Promise<Reply> => {
    const id = next++;
    send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    return reply(id);
  };
  return { request, send, reply, lines };
}

function library(): Repo {
  const made = repo({
    'package.json': packageJson('1.2.0'),
    'marquee.yaml': 'rings:\n  staging: {}\n  production: { after: staging, approvers: [acme-owner] }\n',
    'record.json': EMPTY,
  });
  repos.push(made);
  made.git('tag', '-a', 'v1.2.0', '-m', 'v1.2.0');
  return made;
}

describe('marquee mcp', () => {
  it('starts, names itself, and lists status and plan with the schemas they answer with', async () => {
    const mcp = client(library().dir);
    const started = await mcp.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(started.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'marquee' },
    });
    mcp.send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    const listed = (await mcp.request('tools/list')).result as {
      tools: { name: string; outputSchema: { $id: string }; annotations: object; inputSchema: object }[];
    };
    expect(listed.tools.map((tool) => tool.name)).toEqual(['status', 'plan']);
    expect(listed.tools.map((tool) => tool.outputSchema.$id)).toEqual([
      'https://marquee.kurvball.ca/schema/v1/status.schema.json',
      'https://marquee.kurvball.ca/schema/v1/plan.schema.json',
    ]);
    expect(listed.tools[1]!.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(listed.tools[1]!.inputSchema).toMatchObject({ required: ['ring'] });
  });

  it('answers each tool with what the command prints with --json, a finding as no error, a refusal as one', async () => {
    const mcp = client(library().dir);
    const status = (
      await mcp.request('tools/call', { name: 'status', arguments: { record: 'file:record.json' } })
    ).result as { structuredContent: unknown; content: { text: string }[]; isError: boolean };
    expect(status.isError).toBe(false);
    expect(validatorFor('status')(status.structuredContent)).toBe(true);
    expect(JSON.parse(status.content[0]!.text)).toEqual(status.structuredContent);
    const plan = (
      await mcp.request('tools/call', {
        name: 'plan',
        arguments: { ring: 'production', release: 'v1.2.0', record: 'file:record.json' },
      })
    ).result as { structuredContent: { outcome: string; refusals: { gate: string }[] }; isError: boolean };
    expect(plan.isError).toBe(false);
    expect(validatorFor('plan')(plan.structuredContent)).toBe(true);
    expect(plan.structuredContent.refusals.map((each) => each.gate)).toContain('after');
    const wrong = (
      await mcp.request('tools/call', {
        name: 'plan',
        arguments: { ring: 'nowhere', record: 'file:record.json' },
      })
    ).result as { structuredContent?: unknown; content: { text: string }[]; isError: boolean };
    expect(wrong.isError).toBe(true);
    expect(wrong.structuredContent).toBeUndefined();
    expect(validatorFor('error')(JSON.parse(wrong.content[0]!.text))).toBe(true);
    const unknown = (
      await mcp.request('tools/call', { name: 'plan', arguments: { ring: 'staging', yes: 'true' } })
    ).result as { isError: boolean; content: { text: string }[] };
    expect(unknown.isError).toBe(true);
    expect(JSON.parse(unknown.content[0]!.text)).toMatchObject({
      error: { code: 'usage', says: 'plan takes no yes.' },
    });
  });

  it('writes only the protocol on stdout, and answers what it does not know as JSON-RPC errors', async () => {
    const mcp = client(library().dir);
    expect((await mcp.request('resources/list')).error).toMatchObject({ code: -32601 });
    expect((await mcp.request('tools/call', { name: 'promote', arguments: {} })).error).toMatchObject({
      code: -32602,
    });
    mcp.send('not json');
    expect((await mcp.reply(null)).error).toMatchObject({ code: -32700 });
    expect(mcp.lines.every((line) => (JSON.parse(line) as { jsonrpc: string }).jsonrpc === '2.0')).toBe(true);
  });
});
