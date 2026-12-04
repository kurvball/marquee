import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../../src/usage.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CONTENT = fileURLToPath(new URL('../src/content/docs/', import.meta.url));
const EDIT = 'https://github.com/kurvball/marquee/edit/main';

interface Page {
  path: string;
  title: string;
  description: string;
  type: string;
  editUrl: string;
  source: string;
}

interface Schema {
  title?: string;
  description?: string;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  $ref?: string;
  'x-added-in'?: string;
  additionalProperties?: Schema | boolean;
  default?: unknown;
  discriminator?: { propertyName: string };
  $defs?: Record<string, Schema>;
}

function mdxSafe(text: string): string {
  let fenced = false;
  return text
    .split('\n')
    .map((line) => {
      const fence = /^\s*```/.test(line);
      if (fence) fenced = !fenced;
      if (fenced || fence) return line;
      return line
        .split(/(`[^`]*`)/)
        .map((part) =>
          part.startsWith('`')
            ? part
            : part.replace(/[{}]/g, (brace) => `\\${brace}`).replace(/<(?!\/?[A-Z])/g, '&lt;'),
        )
        .join('');
    })
    .join('\n');
}

function page(meta: Page, imports: string[], body: string[]): void {
  const file = join(CONTENT, meta.path);
  mkdirSync(dirname(file), { recursive: true });
  rmSync(file.replace(/\.mdx$/, '.md'), { force: true });
  const components = '../'.repeat(meta.path.split('/').length + 1);
  writeFileSync(
    file,
    [
      '---',
      `title: ${meta.title}`,
      `description: ${meta.description}`,
      `type: ${meta.type}`,
      `editUrl: ${meta.editUrl}`,
      '---',
      '',
      `import DontEditWarning from '${components}components/DontEditWarning.astro';`,
      ...imports.map((name) => `import ${name} from '${components}components/${name}.astro';`),
      '',
      `<DontEditWarning source="${meta.source}" />`,
      '',
      body.join('\n'),
      '',
    ].join('\n'),
  );
}

const since = (version: string): string => `<Since v="${version}" />`;

function cli(): string[] {
  const sections = COMMANDS.flatMap((command) => [
    `## ${command.name === '--version' ? 'marquee --version' : `marquee ${command.name}`}`,
    '',
    since(command.since),
    '',
    mdxSafe(command.says),
    '',
    'Its usage:',
    '',
    '```sh title="Terminal"',
    command.synopsis,
    '```',
    '',
    ...(command.options.length === 0
      ? []
      : [
          '| Option | Means | Added in |',
          '| --- | --- | --- |',
          ...command.options.map(
            (option) =>
              `| \`${`${option.flag}${option.value ? ` ${option.value}` : ''}`.replaceAll('|', '\\|')}\` | ${mdxSafe(option.says).replaceAll('|', '\\|')} | ${since(option.since)} |`,
          ),
          '',
        ]),
    `It exits with ${mdxSafe(command.exits)}`,
    '',
    'For example:',
    '',
    '```sh title="Terminal"',
    `pnpm exec ${command.example}`,
    '```',
    '',
  ]);
  return [
    'Run `marquee` from inside the project, through your package manager: `pnpm exec marquee`, `yarn marquee` or',
    "`npx --no-install marquee`. Never a bare `npx marquee`: npm's unscoped `marquee` is another package. It finds",
    "`marquee.yaml` in the folder you run it from, or the nearest one above it, up to the repository's root.",
    '',
    'Every command prints its plan. A command that changes anything acts only with `--yes`.',
    '',
    '| Exit code | Means |',
    '| --- | --- |',
    '| 0 | It planned or did what it was asked, and nothing refused it. |',
    '| 1 | A gate or a rule refused it, or a step failed. Nothing after the failing step ran. |',
    "| 2 | It couldn't run: the command line or the config is wrong. It says why on stderr. |",
    '',
    'Every command that takes `--json` prints one JSON object. The [JSON contract](/reference/json/) describes each.',
    '',
    ...sections,
  ];
}

const plural = (type: string): string => (/^[a-z]+$/.test(type) ? `${type}s` : type);

function typeOf(schema: Schema): string {
  if (schema.const !== undefined) return `\`${JSON.stringify(schema.const)}\``;
  if (schema.enum) return schema.enum.map((value) => `\`${JSON.stringify(value)}\``).join(' or ');
  const choices = schema.anyOf ?? schema.oneOf;
  if (choices) return choices.map(typeOf).join(' or ');
  if (schema.$ref) return `\`${schema.$ref.split('/').at(-1)!}\``;
  if (schema.type === 'array') return `list of ${schema.items ? plural(typeOf(schema.items)) : 'values'}`;
  if (Array.isArray(schema.type)) return schema.type.join(' or ');
  return schema.type ?? 'value';
}

function fields(schema: Schema, prefix = ''): string[] {
  const rows: string[] = [];
  for (const [key, value] of Object.entries(schema.properties ?? {})) {
    const path = `${prefix}${key}`;
    const says = mdxSafe(value.description ?? '').replaceAll('|', '\\|');
    const added = value['x-added-in'] === undefined ? '' : ` ${since(value['x-added-in'])}`;
    rows.push(`| \`${path}\` | ${mdxSafe(typeOf(value)).replaceAll('|', '\\|')} | ${says}${added} |`);
    if (value.type === 'object') rows.push(...fields(value, `${path}.`));
    if (value.type === 'array' && value.items?.type === 'object')
      rows.push(...fields(value.items, `${path}[].`));
  }
  return rows;
}

function json(): string[] {
  const folder = join(ROOT, 'schema', 'v1');
  const sections = readdirSync(folder)
    .filter(
      (file) => file.endsWith('.schema.json') && !['common.schema.json', 'config.schema.json'].includes(file),
    )
    .sort()
    .flatMap((file) => {
      const name = file.replace(/\.schema\.json$/, '');
      const schema = JSON.parse(readFileSync(join(folder, file), 'utf8')) as Schema;
      const sample = join(folder, 'samples', `${name}.json`);
      const rows = fields(schema);
      const defs = Object.entries(schema.$defs ?? {}).flatMap(([def, part]) => {
        const partRows = fields(part);
        const samples = readdirSync(join(folder, 'samples'))
          .filter((each) => each.startsWith(`${def}-`))
          .sort();
        return [
          `### ${mdxSafe(part.title ?? def)}`,
          '',
          since(part['x-added-in'] ?? 'unreleased'),
          '',
          `${mdxSafe(part.description ?? '')} Its schema is \`schema/v1/${file}#/$defs/${def}\`.`,
          '',
          ...(partRows.length > 0
            ? ['| Field | Type | Means |', '| --- | --- | --- |', ...partRows, '']
            : []),
          ...samples.flatMap((each) => [
            `\`\`\`json title="schema/v1/samples/${each}"`,
            readFileSync(join(folder, 'samples', each), 'utf8').trim(),
            '```',
            '',
          ]),
        ];
      });
      return [
        `## ${mdxSafe(schema.title ?? name)}`,
        '',
        since(schema['x-added-in'] ?? 'unreleased'),
        '',
        `${mdxSafe(schema.description ?? '')} Its schema is \`schema/v1/${file}\`.`,
        '',
        ...(rows.length > 0 ? ['| Field | Type | Means |', '| --- | --- | --- |', ...rows, ''] : []),
        ...(existsSync(sample)
          ? [
              'A real sample, kept in `schema/v1/samples/` and validated by a test:',
              '',
              `\`\`\`json title="schema/v1/samples/${name}.json"`,
              readFileSync(sample, 'utf8').trim(),
              '```',
              '',
            ]
          : []),
        ...defs,
      ];
    });
  return [
    'Every command that takes `--json` prints one JSON object on stdout and nothing else. Each carries `"v": 1` and has',
    'a JSON Schema in `schema/v1/`, shipped in the package as `@kurvball/marquee/schema/v1/<name>.schema.json`. An',
    'error prints `{"v": 1, "ok": false, "error": {"code", "says"}}`. A new optional field is added within v1; a field that',
    'changes or goes is a new folder, `schema/v2/`, and a major release.',
    '',
    ...sections,
  ];
}

function keyRows(schema: Schema, prefix: string): string[] {
  const rows: string[] = [];
  for (const [key, value] of Object.entries(schema.properties ?? {})) {
    const path = `${prefix}${key}`;
    const fallback = value.default === undefined ? '' : ` Default: \`${JSON.stringify(value.default)}\`.`;
    const says = `${mdxSafe(value.description ?? '')}${fallback}`.replaceAll('|', '\\|');
    rows.push(`| \`${path}\` | ${mdxSafe(typeOf(value)).replaceAll('|', '\\|')} | ${says} |`);
    if (value.type === 'object' && value.properties) rows.push(...keyRows(value, `${path}.`));
    if (value.type === 'array' && value.items?.properties) rows.push(...keyRows(value.items, `${path}[].`));
  }
  return rows;
}

const keyTable = (schema: Schema, prefix = ''): string[] => {
  const rows = keyRows(schema, prefix);
  return rows.length > 0 ? ['| Key | Type | Means |', '| --- | --- | --- |', ...rows, ''] : [];
};

function config(): string[] {
  const schema = JSON.parse(
    readFileSync(join(ROOT, 'schema', 'v1', 'config.schema.json'), 'utf8'),
  ) as Schema & {
    $defs: Record<string, Schema>;
  };
  const top = { ...schema, properties: schema.properties };
  const variants = (name: string, tag: string): string[] =>
    (schema.$defs[name]?.oneOf ?? []).flatMap((variant) => {
      const kind = String(variant.properties?.[tag]?.const ?? '');
      return [`### \`${kind}\``, '', mdxSafe(variant.description ?? ''), '', ...keyTable(variant)];
    });
  return [
    "`marquee.yaml` holds one repository's release pipeline. Its JSON Schema is `schema/v1/config.schema.json`, shipped",
    'in the package; an editor that reads `# yaml-language-server: $schema=…` checks the file as you type. Marquee',
    'refuses a file the schema refuses, and says each problem in plain words.',
    '',
    since(schema['x-added-in'] ?? 'unreleased'),
    '',
    '## Top-level keys',
    '',
    ...keyTable(top),
    '## Units',
    '',
    'Each unit has a `kind`, and the keys its kind takes.',
    '',
    ...variants('unit', 'kind'),
    '## Targets',
    '',
    'Each target has an `adapter`, and the keys its adapter takes.',
    '',
    ...variants('target', 'adapter'),
    '## Rings',
    '',
    mdxSafe(schema.properties?.rings?.description ?? ''),
    '',
    ...keyTable(schema.$defs.ring ?? {}, 'rings.<name>.'),
    '## Gates',
    '',
    mdxSafe(schema.properties?.gates?.description ?? ''),
    '',
    ...keyTable(schema.$defs.gate ?? {}, 'gates.<name>.'),
    '## Custody',
    '',
    mdxSafe(schema.properties?.custody?.description ?? ''),
    '',
    ...keyTable(schema.$defs.custody ?? {}, 'custody.<name>.'),
  ];
}

function changelog(): string[] {
  const text = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
  const start = text.indexOf('\n## ');
  return [
    'Marquee follows [semantic versioning](https://semver.org/spec/v2.0.0.html). This page is `CHANGELOG.md`, which each',
    'release writes from its changesets.',
    mdxSafe(start === -1 ? '\nNo version is released yet.' : text.slice(start)),
  ];
}

page(
  {
    path: 'reference/cli.mdx',
    title: 'CLI',
    description:
      'Every marquee command and its options, generated from the command definitions in src/usage.ts.',
    type: 'reference',
    editUrl: `${EDIT}/src/usage.ts`,
    source: 'src/usage.ts',
  },
  ['Since'],
  cli(),
);
page(
  {
    path: 'reference/json.mdx',
    title: 'JSON contract',
    description:
      'What each marquee command prints with --json, generated from the JSON Schemas Marquee ships.',
    type: 'reference',
    editUrl: `${EDIT}/schema/v1/`,
    source: 'schema/v1/',
  },
  ['Since'],
  json(),
);
page(
  {
    path: 'reference/config.mdx',
    title: 'Config file',
    description: 'Every key of marquee.yaml, generated from its JSON Schema in schema/v1/config.schema.json.',
    type: 'reference',
    editUrl: `${EDIT}/schema/v1/config.schema.json`,
    source: 'schema/v1/config.schema.json',
  },
  ['Since'],
  config(),
);
page(
  {
    path: 'changelog.mdx',
    title: 'Changelog',
    description: 'What changed in each version of Marquee, generated from CHANGELOG.md.',
    type: 'changelog',
    editUrl: `${EDIT}/CHANGELOG.md`,
    source: 'CHANGELOG.md',
  },
  [],
  changelog(),
);
mkdirSync(join(ROOT, 'docs', 'public'), { recursive: true });
writeFileSync(
  join(ROOT, 'docs', 'public', 'SKILL.md'),
  readFileSync(join(ROOT, 'skill', 'marquee', 'SKILL.md')),
);
