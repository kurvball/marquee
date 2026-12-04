import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { MigrationKind, MigrationsUnit } from '../config/types.ts';
import type { Context } from '../context.ts';
import { isObject, parseJson, sha256 } from '../json.ts';

export type Kind = MigrationKind | 'unknown';

export interface Migration {
  readonly unit: string;
  readonly name: string;
  readonly checksum: string | null;
  readonly kind: Kind;
  readonly needs: string | null;
  readonly why: string;
}

const CONTRACT: readonly RegExp[] = [
  /^drop (table|column|view|materialized view|function|procedure|type|schema|trigger|sequence|extension)\b/,
  /^drop index\b/,
  /^alter table \S+ drop (column\b|(?!constraint\b)(?!default\b)\S+$)/,
  /^alter table .* rename\b/,
  /^alter table .* alter (column )?\S+ (type|set data type|set not null)\b/,
  /^alter (type|view|function|sequence|schema) .* rename\b/,
  /^truncate\b/,
];

const EXPAND: readonly RegExp[] = [
  /^create index\b/,
  /^create (table|sequence|type|schema|view|materialized view|function|procedure|extension|role)\b/,
  /^alter table \S+ add (column )?(if not exists )?(?!constraint\b|primary\b|unique\b|foreign\b|check\b|exclude\b)\S+ [^;]*$/,
  /^alter table \S+ add constraint .* not valid$/,
  /^alter table \S+ drop constraint\b/,
  /^alter table \S+ alter (column )?\S+ drop not null$/,
  /^alter table \S+ alter (column )?\S+ set default\b/,
  /^alter table \S+ validate constraint\b/,
  /^grant\b/,
  /^comment on\b/,
  /^insert into\b/,
  /^select\b/,
  /^(set|reset)\b/,
  /^lock table\b/,
  /^begin$|^commit$/,
];

const CREATED =
  /^create (?:or replace )?(?:unique )?(?:table|view|materialized view|function|procedure|type|schema|sequence|role)(?: if not exists)? ([a-z0-9_."]+)/;

const TARGET =
  /^(?:alter (?:table|function|procedure|view|sequence|type|schema)(?: if exists)? ([a-z0-9_."]+)|(?:grant|revoke) .*? on all (?:tables|functions|procedures|sequences|routines) in schema ([a-z0-9_."]+)|(?:grant|revoke) .*? on (?:table |function |procedure |schema |sequence |type )?([a-z0-9_."]+)|create (?:policy|trigger|constraint trigger) \S+ (?:.*? )?on ([a-z0-9_."]+)|create unique index (?:concurrently )?(?:if not exists )?\S+ on (?:only )?([a-z0-9_."]+)|comment on \S+ ([a-z0-9_."]+))/;

const nameOf = (raw: string): string => raw.replaceAll('"', '').replace(/\(.*$/, '');

function statementsOf(sql: string): string[] {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/(\$[A-Za-z_]*\$)[\s\S]*?\1/g, ' $body$ ')
    .split(';')
    .map((each) => each.replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(Boolean);
}

export function classify(sql: string): { kind: Kind; why: string } {
  const created = new Set<string>();
  const statements = statementsOf(sql);
  let unknown: string | null = null;
  for (const statement of statements) {
    const short = statement.length > 80 ? `${statement.slice(0, 77)}…` : statement;
    const made = CREATED.exec(statement);
    const target = TARGET.exec(statement);
    const name = target ? nameOf(target.slice(1).find(Boolean) ?? '') : null;
    if (name !== null && created.has(name)) continue;
    if (CONTRACT.some((pattern) => pattern.test(statement)))
      return { kind: 'contract', why: `it runs \`${short}\`` };
    if (made && !/^create or replace\b/.test(statement)) {
      created.add(nameOf(made[1]!));
      continue;
    }
    if (
      /^alter table \S+ add (column )?(if not exists )?\S+ .*not null/.test(statement) &&
      !/ default /.test(statement)
    ) {
      unknown ??= `it adds a NOT NULL column with no default: \`${short}\``;
      continue;
    }
    if (/^do\b/.test(statement)) {
      unknown ??= "it runs a DO block, whose effect a reading of the SQL can't tell";
      continue;
    }
    if (/^create or replace\b/.test(statement)) {
      unknown ??= `it replaces something the release before may use: \`${short}\``;
      continue;
    }
    if (!EXPAND.some((pattern) => pattern.test(statement)))
      unknown ??= `Marquee can't tell what \`${short}\` does to the release before`;
  }
  if (unknown !== null) return { kind: 'unknown', why: unknown };
  return {
    kind: 'expand',
    why: statements.length === 0 ? 'it holds no statement' : 'every statement only adds',
  };
}

const HEADER = /^\s*--\s*marquee:\s*(expand|contract)(?:\s+needs\s+(\d+\.\d+\.\d+))?/m;

interface Source {
  readonly name: string;
  readonly checksum: string | null;
  readonly sql: string | null;
}

function sourcesOf(ctx: Context, unit: MigrationsUnit): Source[] {
  if (unit.dir !== null) {
    const folder = join(ctx.config.root, unit.dir);
    if (!existsSync(folder)) return [];
    const files = (function walk(at: string): string[] {
      return readdirSync(at, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(join(at, entry.name))
          : entry.name.endsWith('.sql')
            ? [join(at, entry.name)]
            : [],
      );
    })(folder).sort();
    return files.map((file) => {
      const sql = readFileSync(file, 'utf8');
      return { name: relative(folder, file).replace(/\.sql$/, ''), checksum: sha256(sql), sql };
    });
  }
  const manifest = unit.manifest!;
  const file = join(ctx.config.root, manifest.file);
  if (!existsSync(file)) return [];
  const parsed = parseJson(readFileSync(file, 'utf8'));
  const list = parsed.ok && isObject(parsed.value) ? parsed.value[manifest.list] : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown) => {
    if (!isObject(entry) || typeof entry[manifest.name] !== 'string') return [];
    const path =
      manifest.path !== null && typeof entry[manifest.path] === 'string'
        ? join(dirname(file), entry[manifest.path] as string)
        : null;
    const checksum =
      manifest.checksum !== null && typeof entry[manifest.checksum] === 'string'
        ? (entry[manifest.checksum] as string)
        : null;
    return [
      {
        name: entry[manifest.name] as string,
        checksum,
        sql: path !== null && existsSync(path) ? readFileSync(path, 'utf8') : null,
      },
    ];
  });
}

export function migrationsOf(ctx: Context, unit: MigrationsUnit): Migration[] {
  return sourcesOf(ctx, unit).map((source) => {
    const declared = unit.kinds[source.name];
    const header = source.sql === null ? null : HEADER.exec(source.sql);
    const needs = unit.needs[source.name] ?? header?.[2] ?? null;
    if (declared)
      return {
        unit: unit.name,
        name: source.name,
        checksum: source.checksum,
        kind: declared,
        needs,
        why: 'marquee.yaml declares it',
      };
    if (header)
      return {
        unit: unit.name,
        name: source.name,
        checksum: source.checksum,
        kind: header[1] as MigrationKind,
        needs,
        why: 'its header declares it',
      };
    if (source.sql === null) {
      return {
        unit: unit.name,
        name: source.name,
        checksum: source.checksum,
        kind: 'unknown',
        needs,
        why: 'Marquee has no SQL to read for it',
      };
    }
    const read = classify(source.sql);
    return {
      unit: unit.name,
      name: source.name,
      checksum: source.checksum,
      kind: read.kind,
      needs,
      why: read.why,
    };
  });
}
