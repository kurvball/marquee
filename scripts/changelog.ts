import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VERSION_HEADING = /^## (\d+\.\d+\.\d+(?:-[\w.]+)?)$/;
const HEADING = /^## /;
const DATED = /^_Released \d{4}-\d{2}-\d{2}\._$/;

export interface Tidied {
  text: string;
  moved: string[];
}

function isIntro(line: string): boolean {
  return line.trim() !== '' && !/^\s/.test(line) && !line.startsWith('#') && !line.startsWith('-');
}

function placed(lines: string[]): string[] {
  const title = lines[0] ?? '# Changelog';
  const rest = lines.slice(1);
  const intro = rest.findIndex(isIntro);
  const later = rest.findIndex((line, i) => i > intro && HEADING.test(line));
  if (intro === -1 || !rest.slice(0, intro).some((line) => VERSION_HEADING.test(line))) return lines;
  const firstOld = later === -1 ? rest.length : later;
  const trim = (block: string[]) => block.join('\n').trim();
  const blocks = [trim(rest.slice(intro, firstOld)), trim(rest.slice(0, intro)), trim(rest.slice(firstOld))];
  return [title, '', ...blocks.filter(Boolean).join('\n\n').split('\n')];
}

const COMMIT = /^- [0-9a-f]{7,40}: /;

function cleaned(lines: string[]): string[] {
  let ours = false;
  return lines.map((line) => {
    if (HEADING.test(line)) ours = VERSION_HEADING.test(line);
    if (!ours) return line;
    return /^\s+$/.test(line) ? '' : line.replace(COMMIT, '- ');
  });
}

export function tidyChangelog(text: string, today: string): Tidied {
  const lines = cleaned(placed(text.replace(/\n+$/, '').split('\n')));
  const moved: string[] = [];
  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    const version = VERSION_HEADING.exec(line)?.[1];
    if (!version) return;
    const next = lines.slice(i + 1).find((later) => later.trim() !== '');
    if (next && DATED.test(next)) return;
    moved.push(version);
    out.push('', `_Released ${today}._`);
  });
  const tidied = `${out.join('\n')}\n`;
  return { text: moved.length > 0 || tidied !== `${text.replace(/\n+$/, '')}\n` ? tidied : text, moved };
}

export function changelogSection(text: string, version: string): string | null {
  const lines = text.split('\n');
  const start = lines.findIndex(
    (line) => line === `## [${version}]` || line.startsWith(`## [${version}] `) || line === `## ${version}`,
  );
  if (start === -1) return null;
  const end = lines.findIndex((line, i) => i > start && HEADING.test(line));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((line) => !DATED.test(line))
    .join('\n')
    .trim();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
  const today = new Date().toISOString().slice(0, 10);
  const tidied = tidyChangelog(readFileSync(file, 'utf8'), today);
  writeFileSync(file, tidied.text);
  process.stdout.write(
    tidied.moved.length > 0
      ? `CHANGELOG.md: ${tidied.moved.join(', ')} dated ${today}, below the introduction.\n`
      : 'CHANGELOG.md: nothing new to place.\n',
  );
}
