import { describe, expect, it } from 'vitest';
import { changelogSection, tidyChangelog } from '../src/pieces/changelog.ts';

const KEPT = [
  '# Changelog',
  '',
  'Every change a user would notice is written down here, newest first.',
  '',
  '## [1.0.1] - 2026-12-03',
  '',
  '### Fixed',
  '',
  '- The drive starts first.',
  '',
  '## [1.0.0] - 2026-12-03',
  '',
  '- The first release.',
  '',
].join('\n');

const versioned = KEPT.replace(
  '# Changelog\n',
  '# Changelog\n\n## 1.1.0\n\n### Minor Changes\n\n- abc1234: A new command.\n\n### Patch Changes\n\n- def5678: A fix.\n',
);

describe('the changelog after changeset version', () => {
  it('moves the new version below the introduction, dated, and leaves the history alone', () => {
    const tidied = tidyChangelog(versioned, '2026-12-04');
    expect(tidied.moved).toEqual(['1.1.0']);
    expect(tidied.text).toBe(
      [
        '# Changelog',
        '',
        'Every change a user would notice is written down here, newest first.',
        '',
        '## 1.1.0',
        '',
        '_Released 2026-12-04._',
        '',
        '### Minor Changes',
        '',
        '- A new command.',
        '',
        '### Patch Changes',
        '',
        '- A fix.',
        '',
        '## [1.0.1] - 2026-12-03',
        '',
        '### Fixed',
        '',
        '- The drive starts first.',
        '',
        '## [1.0.0] - 2026-12-03',
        '',
        '- The first release.',
        '',
      ].join('\n'),
    );
  });

  it('keeps every paragraph of a changeset in its entry', () => {
    const long = KEPT.replace(
      '# Changelog\n',
      '# Changelog\n\n## 1.0.2\n\n### Patch Changes\n\n- abc1234: A fix.\n  \n  Its second paragraph, indented.\n',
    );
    const tidied = tidyChangelog(long, '2026-12-04').text;
    expect(changelogSection(tidied, '1.0.2')).toBe(
      '### Patch Changes\n\n- A fix.\n\n  Its second paragraph, indented.',
    );
    expect(tidied.indexOf('Every change a user')).toBeLessThan(tidied.indexOf('## 1.0.2'));
  });

  it('dates a version once, however often it runs', () => {
    const once = tidyChangelog(versioned, '2026-12-04').text;
    expect(tidyChangelog(once, '2026-12-05').text).toBe(once);
  });

  it('leaves a changelog with no introduction in order, and dates only the version it is told', () => {
    const bare = [
      '# @acme/lib',
      '',
      '## 1.1.1',
      '',
      '### Patch Changes',
      '',
      '- A fix.',
      '',
      '## 1.1.0',
      '',
      '_Released 2026-12-01._',
      '',
      '### Minor Changes',
      '',
      '- A feature.',
      '',
      '## 1.0.0',
      '',
      'A note in prose, under an old version.',
      '',
      '- The first release, never dated.',
      '',
    ].join('\n');
    const tidied = tidyChangelog(bare, '2026-12-04', '1.1.1');
    expect(tidied.moved).toEqual(['1.1.1']);
    expect(tidied.text).toBe(bare.replace('## 1.1.1\n', '## 1.1.1\n\n_Released 2026-12-04._\n'));
  });

  it('dates the next release too, which Changesets writes just above the last', () => {
    const first = tidyChangelog(versioned, '2026-12-04').text;
    const next = first.replace(
      '## 1.1.0\n',
      '## 1.1.1\n\n### Patch Changes\n\n- 9abcdef: Another fix.\n\n## 1.1.0\n',
    );
    const tidied = tidyChangelog(next, '2026-12-05');
    expect(tidied.moved).toEqual(['1.1.1']);
    expect(tidied.text).toContain('## 1.1.1\n\n_Released 2026-12-05._\n\n### Patch Changes');
    expect(tidied.text).toContain('## 1.1.0\n\n_Released 2026-12-04._');
    const order = ['Every change a user', '## 1.1.1', '## 1.1.0', '## [1.0.1]'].map((mark) =>
      tidied.text.indexOf(mark),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('drops the commit Changesets puts before each entry, only in its own sections', () => {
    const kept = KEPT.replace('- The first release.', '- abc1234: a hash a person wrote.');
    const text = kept.replace(
      '# Changelog\n',
      '# Changelog\n\n## 1.1.0\n\n### Patch Changes\n\n- 0123456789abcdef: A fix.\n',
    );
    const tidied = tidyChangelog(text, '2026-12-04').text;
    expect(changelogSection(tidied, '1.1.0')).toBe('### Patch Changes\n\n- A fix.');
    expect(tidied).toContain('- abc1234: a hash a person wrote.');
  });

  it('changes nothing when no version came in', () => {
    expect(tidyChangelog(KEPT, '2026-12-04')).toEqual({ text: KEPT, moved: [] });
  });

  it('gives a version its section, as the release notes', () => {
    const tidied = tidyChangelog(versioned, '2026-12-04').text;
    expect(changelogSection(tidied, '1.1.0')).toBe(
      '### Minor Changes\n\n- A new command.\n\n### Patch Changes\n\n- A fix.',
    );
    expect(changelogSection(tidied, '1.0.0')).toBe('- The first release.');
    expect(changelogSection(tidied, '0.9.0')).toBeNull();
  });
});

describe('the first release', () => {
  it('goes below the introduction even when no older version is there', () => {
    const empty = '# Changelog\n\nEvery version of Marquee, newest first.\n';
    const first = empty.replace(
      '# Changelog\n',
      '# Changelog\n\n## 0.1.0\n\n### Minor Changes\n\n- abc1234: The bar.\n',
    );
    const tidied = tidyChangelog(first, '2026-12-04');
    expect(tidied.moved).toEqual(['0.1.0']);
    expect(tidied.text).toBe(
      '# Changelog\n\nEvery version of Marquee, newest first.\n\n## 0.1.0\n\n_Released 2026-12-04._\n\n### Minor Changes\n\n- The bar.\n',
    );
  });
});

describe('announce blocks', () => {
  const announced = KEPT.replace(
    '# Changelog\n',
    [
      '# Changelog',
      '',
      '## 1.1.0',
      '',
      '### Minor Changes',
      '',
      '- abc1234: Prices are sent and written with two decimals.',
      '',
      '  ```announce',
      '  rehearse: packages/api/items.hurl#The owner sees every item',
      '  cast: pricing-assistant',
      '  ```',
      '',
      '- def5678: A new command.',
      '',
      '  ```ts',
      '  const kept = true;',
      '  ```',
      '',
    ].join('\n'),
  );

  it('drops them from the new section and its notes, and keeps every other fence', () => {
    const tidied = tidyChangelog(announced, '2026-12-04').text;
    expect(tidied).not.toContain('announce');
    expect(tidied).not.toContain('rehearse:');
    expect(changelogSection(tidied, '1.1.0')).toBe(
      [
        '### Minor Changes',
        '',
        '- Prices are sent and written with two decimals.',
        '',
        '- A new command.',
        '',
        '  ```ts',
        '  const kept = true;',
        '  ```',
      ].join('\n'),
    );
  });

  it('keeps a section written by hand, and drops a block a release note would otherwise show', () => {
    const history = `${KEPT}\n## [0.9.0]\n\n- Old.\n\n  \`\`\`announce\n  rehearse: old\n  \`\`\`\n`;
    expect(tidyChangelog(history, '2026-12-04').text).toContain('rehearse: old');
    expect(changelogSection(history, '0.9.0')).toBe('- Old.');
  });
});
