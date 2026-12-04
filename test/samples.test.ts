import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { configFrom } from '../src/config/load.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function pages(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return pages(path);
    return /\.mdx?$/.test(entry.name) ? [path] : [];
  });
}

function dedented(text: string): string {
  const lines = text.split('\n');
  const indent = Math.min(
    ...lines.filter((line) => line.trim() !== '').map((line) => /^ */.exec(line)![0].length),
  );
  return lines.map((line) => line.slice(indent)).join('\n');
}

const BLOCK = /```yaml title="marquee\.yaml"\n([\s\S]*?)\n\s*```/g;

const samples = [...pages(join(ROOT, 'docs', 'src', 'content', 'docs')), join(ROOT, 'README.md')].flatMap(
  (file) =>
    [...readFileSync(file, 'utf8').matchAll(BLOCK)].map((match, i) => ({
      name: `${file.slice(ROOT.length)} #${i + 1}`,
      text: dedented(match[1]!),
    })),
);

describe('every marquee.yaml in the docs', () => {
  it('is there to check', () => {
    expect(samples.length).toBeGreaterThan(3);
  });

  it.each(samples)('$name parses and passes the schema', ({ text }) => {
    const raw = parse(text) as Record<string, unknown>;
    expect(() => configFrom('marquee.yaml', raw)).not.toThrow();
  });
});
