const VERSION_HEADING = /^## (\d+\.\d+\.\d+(?:-[\w.]+)?)$/;
const HEADING = /^## /;
const DATED = /^_Released \d{4}-\d{2}-\d{2}\._$/;

export interface Tidied {
  text: string;
  moved: string[];
}

function isIntro(line: string): boolean {
  return (
    line.trim() !== '' &&
    !/^\s/.test(line) &&
    !line.startsWith('#') &&
    !line.startsWith('-') &&
    !DATED.test(line)
  );
}

function placed(lines: string[]): string[] {
  const title = lines[0] ?? '# Changelog';
  const rest = lines.slice(1);
  const second = rest.findIndex(
    (line, i) => HEADING.test(line) && rest.slice(0, i).some((each) => HEADING.test(each)),
  );
  const intro = rest.slice(0, second === -1 ? rest.length : second).findIndex(isIntro);
  const later = rest.findIndex((line, i) => i > intro && HEADING.test(line));
  if (intro === -1 || !rest.slice(0, intro).some((line) => VERSION_HEADING.test(line))) return lines;
  const firstOld = later === -1 ? rest.length : later;
  const trim = (block: string[]) => block.join('\n').trim();
  const blocks = [trim(rest.slice(intro, firstOld)), trim(rest.slice(0, intro)), trim(rest.slice(firstOld))];
  return [title, '', ...blocks.filter(Boolean).join('\n\n').split('\n')];
}

const COMMIT = /^- [0-9a-f]{7,40}: /;
const ANNOUNCE_OPENS = /^\s*```announce\s*$/;
const FENCE_CLOSES = /^\s*```\s*$/;

export function withoutAnnounce(lines: readonly string[]): string[] {
  const out: string[] = [];
  let announcing = false;
  for (const line of lines) {
    if (announcing) {
      if (FENCE_CLOSES.test(line)) announcing = false;
      continue;
    }
    if (ANNOUNCE_OPENS.test(line)) {
      announcing = true;
      while (out.at(-1)?.trim() === '') out.pop();
      continue;
    }
    out.push(line);
  }
  return out;
}

function cleaned(lines: string[]): string[] {
  let ours = false;
  const out: string[] = [];
  let section: string[] = [];
  const flush = (): void => {
    out.push(...(ours ? withoutAnnounce(section) : section));
    section = [];
  };
  for (const line of lines) {
    if (HEADING.test(line)) {
      flush();
      ours = VERSION_HEADING.test(line);
    }
    section.push(!ours ? line : /^\s+$/.test(line) ? '' : line.replace(COMMIT, '- '));
  }
  flush();
  return out;
}

export function tidyChangelog(text: string, today: string, only?: string): Tidied {
  const lines = cleaned(placed(text.replace(/\n+$/, '').split('\n')));
  const moved: string[] = [];
  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    const version = VERSION_HEADING.exec(line)?.[1];
    if (!version || (only !== undefined && version !== only)) return;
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
  return withoutAnnounce(lines.slice(start + 1, end === -1 ? undefined : end))
    .filter((line) => !DATED.test(line))
    .join('\n')
    .trim();
}
