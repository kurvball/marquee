import { describe, expect, it } from 'vitest';
import { problemsIn } from '../scripts/docs-check.ts';

describe("the docs' voice and style", () => {
  it('names each line that talks as "we", leaves a code block untitled, or links with no place', () => {
    const page = [
      '---',
      'title: We',
      '---',
      '',
      'We ship it. Read [the guide](/guides/), not [here](/x/) or [](/y/).',
      "`we` in code is fine, and so is [`llms.txt`](/llms.txt). Let's go.",
      '',
      '```yaml',
      'we: inside a block is fine',
      '```',
      '',
      '```sh title="Terminal"',
      'pnpm exec marquee status',
    ].join('\n');
    expect(problemsIn(page)).toEqual([
      '5: says "we": address the reader as "you"',
      '5: a link says only "here": say where it goes',
      '5: a link has no words: say where it goes',
      '6: says "let\'s": say what to do, in the imperative',
      '8: a code block has no title: give it its file name, or Terminal',
      '13: a code block is never closed',
    ]);
  });
});
