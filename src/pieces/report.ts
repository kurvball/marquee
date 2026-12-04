import type { Annotation, Link } from './gates.ts';

// A comment planted to show a failing Ashlar row; this branch is dropped after.
export const MARKER = '<!-- marquee:report -->';
const LIMIT = 60_000;

export interface Gated {
  readonly gate: string;
  readonly ok: boolean;
  readonly summary: string;
  readonly details?: string;
  readonly annotations?: readonly Annotation[];
  readonly links?: readonly Link[];
  readonly exit?: number;
}

const unanswered = (gate: Gated): boolean =>
  !gate.ok && gate.exit !== undefined && (gate.exit > 1 || gate.exit < 0);
const markOf = (gate: Gated): string => (gate.ok ? '✅' : unanswered(gate) ? '⚠️' : '❌');

export interface CheckAnnotation {
  readonly path: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly start_column?: number;
  readonly end_column?: number;
  readonly annotation_level: 'failure' | 'warning' | 'notice';
  readonly message: string;
  readonly title?: string;
}

export interface Report {
  readonly ok: boolean;
  readonly title: string;
  readonly comment: string;
  readonly annotations: readonly CheckAnnotation[];
}

const LEVELS: Readonly<Record<string, CheckAnnotation['annotation_level']>> = {
  error: 'failure',
  warning: 'warning',
  notice: 'notice',
};

export function annotationOf(each: Annotation): CheckAnnotation {
  const start = each.line ?? 1;
  const end = Math.max(each.endLine ?? start, start);
  const columns =
    start === end && each.column !== undefined
      ? { start_column: each.column, end_column: Math.max(each.endColumn ?? each.column, each.column) }
      : {};
  return {
    path: each.file,
    start_line: start,
    end_line: end,
    ...columns,
    annotation_level: LEVELS[each.level] ?? 'notice',
    message: each.message.slice(0, 60_000),
    ...(each.title ? { title: each.title.slice(0, 255) } : {}),
  };
}

const escaped = (text: string): string => text.replaceAll('|', '\\|');

function shortened(details: string, room: number): string {
  if (details.length <= room) return details;
  const cut = details.slice(0, Math.max(room - 80, 0));
  const fences = (cut.match(/^\s*(```|~~~)/gm) ?? []).length;
  return `${cut}${fences % 2 === 1 ? '\n```' : ''}\n\n…shortened here: the check run's annotations hold the rest.`;
}

export function reportOf(gates: readonly Gated[], name = 'Marquee'): Report {
  const failed = gates.filter((gate) => !gate.ok);
  const ok = failed.length === 0;
  const silent = failed.filter(unanswered).length;
  const said = [
    ...(failed.length > silent
      ? [`${failed.length - silent} of ${gates.length} ${gates.length === 1 ? 'gate fails' : 'gates fail'}`]
      : []),
    ...(silent > 0
      ? [
          failed.length > silent
            ? `${silent} couldn't answer`
            : `${silent} of ${gates.length} ${gates.length === 1 ? 'gate' : 'gates'} couldn't answer`,
        ]
      : []),
  ];
  const title =
    gates.length === 0 ? 'No gate ran' : ok ? `Every gate passes (${gates.length})` : said.join(', ');
  const links = gates.flatMap((gate) => (gate.links ?? []).map((link) => ({ gate: gate.gate, ...link })));
  const previews = links.filter((link) => link.kind === 'preview');
  const head = [
    MARKER,
    `## ${name}: ${title}`,
    '',
    ...(previews.length > 0
      ? [
          `**Previews:** ${previews.map((link) => `[${escaped(link.title)}](${link.url}) (${link.gate})`).join(' · ')}`,
          '',
        ]
      : []),
    '| | Gate | Summary |',
    '| --- | --- | --- |',
    ...gates.map((gate) => `| ${markOf(gate)} | ${escaped(gate.gate)} | ${escaped(gate.summary)} |`),
  ];
  const opened = [...failed, ...gates.filter((gate) => gate.ok)].filter(
    (gate) => gate.details || (gate.links ?? []).some((link) => link.kind !== 'preview'),
  );
  const room = Math.floor((LIMIT - head.join('\n').length) / Math.max(opened.length, 1)) - 200;
  const sections = opened.map((gate) => {
    const more = (gate.links ?? []).filter((link) => link.kind !== 'preview');
    return [
      '',
      `<details${gate.ok ? '' : ' open'}><summary>${markOf(gate)} ${gate.gate}: ${gate.summary}</summary>`,
      '',
      ...(gate.details ? [shortened(gate.details, room), ''] : []),
      ...(more.length > 0
        ? [more.map((link) => `[${escaped(link.title)}](${link.url})`).join(' · '), '']
        : []),
      '</details>',
    ].join('\n');
  });
  const annotations = gates.flatMap((gate) => (gate.annotations ?? []).map(annotationOf));
  return { ok, title, comment: `${[...head, ...sections].join('\n')}\n`, annotations };
}
