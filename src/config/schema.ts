import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';

const cache = new Map<string, ValidateFunction>();

export function schemaFile(name: string): string {
  return fileURLToPath(new URL(`../../schema/v1/${name}.schema.json`, import.meta.url));
}

export function validatorFor(name: string): ValidateFunction {
  const found = cache.get(name);
  if (found) return found;
  const ajv = new Ajv2020({
    allErrors: true,
    verbose: true,
    discriminator: true,
    strict: true,
    strictRequired: false,
  });
  ajv.addKeyword('x-added-in');
  const [file, pointer] = name.split('#') as [string, string | undefined];
  const schema = JSON.parse(readFileSync(schemaFile(file), 'utf8')) as { $id: string };
  const validate =
    pointer === undefined ? ajv.compile(schema) : ajv.addSchema(schema).getSchema(`${schema.$id}#${pointer}`);
  if (!validate) throw new Error(`${name} names no schema.`);
  cache.set(name, validate);
  return validate;
}

export function whereOf(path: string): string {
  if (path === '') return 'the file';
  return path
    .split('/')
    .slice(1)
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce((at, part) => (/^\d+$/.test(part) ? `${at}[${part}]` : at === '' ? part : `${at}.${part}`), '');
}

const KINDS: Readonly<Record<string, string>> = {
  array: 'a list',
  object: 'a map of keys',
  string: 'a string',
  boolean: 'true or false',
  integer: 'a whole number',
  number: 'a number',
};

const listed = (values: readonly unknown[]): string =>
  values
    .map((value) => `\`${String(value)}\``)
    .join(', ')
    .replace(/, ([^,]*)$/, ' or $1');

export function wordsFor(error: ErrorObject): string {
  const where = `\`${whereOf(error.instancePath)}\``;
  const params = error.params as Record<string, unknown>;
  const schema = (error.parentSchema ?? {}) as { description?: string };
  switch (error.keyword) {
    case 'additionalProperties':
      return `${where} has \`${String(params.additionalProperty)}\`, which Marquee doesn't know.`;
    case 'required':
      return `${where} needs \`${String(params.missingProperty)}\`.`;
    case 'type':
      return `${where} should be ${KINDS[String(params.type)] ?? String(params.type)}.`;
    case 'enum':
      return `${where} is \`${String(error.data)}\`; it can be ${listed(params.allowedValues as unknown[])}.`;
    case 'const':
      return `${where} can only be \`${String(params.allowedValue)}\`.`;
    case 'discriminator':
      return `${where} has ${String(params.tag)} \`${String(params.tagValue)}\`, which Marquee doesn't know.`;
    case 'pattern':
      return `${where} is \`${String(error.data)}\`, which isn't the form it needs.${schema.description ? ` ${schema.description}` : ''}`;
    case 'propertyNames':
      return `${where} has the key \`${String(params.propertyName)}\`; keys there are lowercase words joined by hyphens.`;
    case 'minItems':
    case 'minLength':
    case 'minProperties':
      return `${where} is empty.`;
    case 'uniqueItems':
      return `${where} names the same item twice.`;
    default:
      return `${where} ${error.message ?? 'is wrong'}.`;
  }
}

export function problemsOf(errors: readonly ErrorObject[] | null | undefined): string[] {
  const said = (errors ?? [])
    .filter((error) => !(error.keyword === 'pattern' && error.propertyName !== undefined))
    .map(wordsFor);
  return [...new Set(said)];
}
