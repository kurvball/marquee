import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGES = 'docs/src/content/docs';
const FENCE = /^\s*(`{3,}|~{3,})(\S*)(.*)$/;
const CODE_SPAN = /`[^`]*`/g;
const WORDS: readonly [RegExp, string][] = [
  [/\bwe\b/i, 'says "we": address the reader as "you"'],
  [/\b(?:our|us)\b/i, 'says "our" or "us": address the reader as "you"'],
  [/\blet['’]s\b/i, 'says "let\'s": say what to do, in the imperative'],
  [/\byou should\b/i, 'says "you should": say what to do'],
  [/\blike so\b/i, 'says "like so": put a full sentence before the code block'],
];
const VAGUE = /\[\s*(here|click here|read more|more|this|this page|link)\s*\]\(/i;
const EMPTY_LINK = /\[\s*\]\(/;

export function problemsIn(text: string): string[] {
  const found: string[] = [];
  const lines = text.split('\n');
  let start = 0;
  if (lines[0] === '---') start = lines.indexOf('---', 1) + 1;
  let fence: string | null = null;
  lines.forEach((line, index) => {
    if (index < start) return;
    const at = `${index + 1}`;
    const opening = FENCE.exec(line);
    if (fence !== null) {
      if (opening && opening[1] === fence && opening[2] === '' && opening[3]!.trim() === '') fence = null;
      return;
    }
    if (opening) {
      fence = opening[1]!;
      if (!/\btitle="[^"]+"/.test(opening[3]!))
        found.push(`${at}: a code block has no title: give it its file name, or Terminal`);
      return;
    }
    if (/^(import|export) /.test(line)) return;
    const prose = line.replace(CODE_SPAN, '');
    for (const [word, says] of WORDS) if (word.test(prose)) found.push(`${at}: ${says}`);
    const vague = VAGUE.exec(prose);
    if (vague !== null) found.push(`${at}: a link says only "${vague[1]!}": say where it goes`);
    if (EMPTY_LINK.test(line)) found.push(`${at}: a link has no words: say where it goes`);
    if (/<Code\b/.test(line) && !/\btitle="[^"]+"/.test(line))
      found.push(`${at}: a code block has no title: give it its file name, or Terminal`);
  });
  if (fence !== null) found.push(`${lines.length}: a code block is never closed`);
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pages = execFileSync('git', ['ls-files', '-z', '--', `${PAGES}/*.md`, `${PAGES}/*.mdx`], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);
  const found = pages.flatMap((page) =>
    problemsIn(readFileSync(join(ROOT, page), 'utf8')).map((problem) => `${page}:${problem}`),
  );
  if (found.length > 0) {
    process.stderr.write(
      `${found.join('\n')}\n\n${found.length} ${found.length === 1 ? 'line breaks' : 'lines break'} the docs' voice and style rules (CONTRIBUTING.md, Docs).\n`,
    );
    process.exit(1);
  }
  process.stdout.write(`The docs' ${pages.length} pages keep the voice and style rules.\n`);
}
