import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { schemaFile } from '../config/schema.ts';
import { isObject, parseJson } from '../json.ts';
import { VERSION } from '../version.ts';

export interface Served {
  readonly input: NodeJS.ReadableStream;
  readonly write: (text: string) => void;
  readonly run: (argv: readonly string[]) => { code: number; out: string };
}

interface Argument {
  readonly flag: string | null;
  readonly description: string;
  readonly required?: boolean;
}

interface Tool {
  readonly name: string;
  readonly description: string;
  readonly schema: string;
  readonly args: Readonly<Record<string, Argument>>;
}

const COMMON: Readonly<Record<string, Argument>> = {
  config: { flag: '--config', description: 'Reads this config file instead of the nearest marquee.yaml.' },
  record: {
    flag: '--record',
    description: 'Where the record is: `github` (the default) or `file:<path>` for a file record.',
  },
};

const TOOLS: readonly Tool[] = [
  {
    name: 'status',
    description:
      'Says what runs in each ring, which release production runs and where Marquee read it, and the open release lines. It changes nothing. Answers with schema/v1/status.schema.json.',
    schema: 'status',
    args: COMMON,
  },
  {
    name: 'plan',
    description:
      'Prints everything moving a release into a ring would do, step by step with each command and API call, and every gate that refuses it. It changes nothing. Answers with schema/v1/plan.schema.json.',
    schema: 'plan',
    args: {
      ring: { flag: null, description: 'The ring to plan for, from marquee.yaml.', required: true },
      release: {
        flag: '--release',
        description: "The release to plan, such as v1.2.0; the version file's by default.",
      },
      inputCommit: { flag: '--input-commit', description: "The commit to take the ring's input at." },
      ...COMMON,
    },
  },
];

const PROTOCOLS: readonly string[] = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS =
  'Marquee releases a project through the rings it chooses. Its tools read and change nothing: `status` says what runs where, and `plan` says what moving a release into a ring would do and what refuses it. The marquee skill teaches the loop: read the status, read the plan, and leave --yes to a person.';

function schemaOf(name: string): Record<string, unknown> {
  const { $schema: _draft, ...rest } = JSON.parse(readFileSync(schemaFile(name), 'utf8')) as Record<
    string,
    unknown
  >;
  return rest;
}

function listed(tool: Tool): Record<string, unknown> {
  const required = Object.entries(tool.args)
    .filter(([, arg]) => arg.required)
    .map(([name]) => name);
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(tool.args).map(([name, arg]) => [
          name,
          { type: 'string', description: arg.description },
        ]),
      ),
      ...(required.length > 0 ? { required } : {}),
    },
    outputSchema: schemaOf(tool.schema),
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  };
}

const textOf = (value: unknown): { type: 'text'; text: string } => ({
  type: 'text',
  text: JSON.stringify(value),
});

function refused(says: string): Record<string, unknown> {
  return { content: [textOf({ v: 1, ok: false, error: { code: 'usage', says } })], isError: true };
}

function called(tool: Tool, args: Record<string, unknown>, served: Served): Record<string, unknown> {
  const unknown = Object.keys(args).filter((name) => !(name in tool.args));
  if (unknown.length > 0) return refused(`${tool.name} takes no ${unknown.join(', ')}.`);
  for (const [name, arg] of Object.entries(tool.args)) {
    if (args[name] === undefined && arg.required) return refused(`${tool.name} needs ${name}.`);
    if (args[name] !== undefined && typeof args[name] !== 'string') return refused(`${name} is a string.`);
  }
  const argv = [tool.name];
  for (const [name, arg] of Object.entries(tool.args)) {
    const value = args[name] as string | undefined;
    if (value === undefined) continue;
    if (arg.flag === null) argv.push(value);
    else argv.push(arg.flag, value);
  }
  const ran = served.run([...argv, '--json']);
  const parsed = parseJson(ran.out);
  const value = parsed.ok
    ? parsed.value
    : { v: 1, ok: false, error: { code: 'failed', says: ran.out.trim() } };
  const error = isObject(value) && isObject(value.error);
  const failedStep = isObject(value) && value.outcome === 'failed';
  return {
    content: [textOf(value)],
    ...(error ? {} : { structuredContent: value }),
    isError: error || failedStep,
  };
}

function answer(message: Record<string, unknown>, served: Served): Record<string, unknown> | null {
  const id = message.id;
  const params = isObject(message.params) ? message.params : {};
  const result = (value: unknown) => ({ jsonrpc: '2.0', id, result: value });
  const fault = (code: number, text: string) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  if (id === undefined) return null;
  switch (message.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return result({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'marquee', version: VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return result({});
    case 'tools/list':
      return result({ tools: TOOLS.map(listed) });
    case 'tools/call': {
      const tool = TOOLS.find((each) => each.name === params.name);
      if (!tool) return fault(-32602, `Marquee has no tool ${String(params.name)}.`);
      return result(called(tool, isObject(params.arguments) ? params.arguments : {}, served));
    }
    default:
      return fault(-32601, `Marquee's server answers no ${String(message.method)}.`);
  }
}

export function serve(served: Served): void {
  const lines = createInterface({ input: served.input });
  lines.on('line', (line) => {
    if (line.trim() === '') return;
    const parsed = parseJson(line);
    if (!parsed.ok || !isObject(parsed.value)) {
      served.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'That line is not JSON.' } })}\n`,
      );
      return;
    }
    const reply = answer(parsed.value, served);
    if (reply !== null) served.write(`${JSON.stringify(reply)}\n`);
  });
}
