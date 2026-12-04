import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';
import starlightLlmsTxt from 'starlight-llms-txt';

const site = process.env.DOCS_SITE || 'https://marquee.kurvball.ca';
const base = (process.env.DOCS_BASE || '').replace(/\/+$/, '');

const llmsTxt = starlightLlmsTxt({
  description:
    'Marquee releases a project through the rings it chooses: it builds each release once at its tag, moves the same release from ring to ring, and ships a hotfix from the tag production runs without the work waiting in staging. Gates are commands that answer in JSON, and every record lives on GitHub.',
  details:
    'Run Marquee through a package manager (`pnpm exec marquee`), never a bare `npx marquee`, which fetches an unrelated package. Every command prints its plan and acts only with `--yes`. Every command that takes `--json` prints one JSON value whose shape the JSON contract page describes.',
  customSets: [
    {
      label: 'Start',
      paths: ['index', 'get-started', 'tutorial/**'],
      description: 'what Marquee is, how to install it, and a tutorial',
    },
    {
      label: 'Learn',
      paths: ['concepts/**'],
      description: 'lines, releases, rings, gates, flow-back and the record',
    },
    {
      label: 'Do',
      paths: ['guides/**', 'recipes/**', 'examples/**'],
      description: 'guides, recipes and examples for one task each',
    },
    {
      label: 'Look up',
      paths: ['reference/**', 'upgrade/**', 'changelog'],
      description: 'the CLI, the config file, the JSON contract, upgrade guides and the changelog',
    },
    {
      label: 'For agents',
      paths: ['agent-skill'],
      description: 'the skill for coding agents that release with Marquee',
    },
  ],
  exclude: ['404'],
});

export default defineConfig({
  site,
  ...(base && { base }),
  markdown: { smartypants: false },
  integrations: [
    starlight({
      title: 'Marquee',
      description: 'Release through rings: build once, promote the same release, and ship a hotfix alone.',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/kurvball/marquee' }],
      editLink: { baseUrl: 'https://github.com/kurvball/marquee/edit/main/docs/' },
      components: { SiteTitle: './src/components/SiteTitle.astro' },
      lastUpdated: false,
      favicon: '/favicon.svg',
      disable404Route: true,
      plugins: [
        llmsTxt,
        ...(base ? [] : [starlightLinksValidator({ errorOnRelativeLinks: false, exclude: ['/llms*.txt'] })]),
      ],
      sidebar: [
        {
          label: 'Start',
          items: [
            { label: 'Overview', link: '/' },
            { label: 'Get started', link: '/get-started/' },
            { label: 'Tutorial', items: [{ autogenerate: { directory: 'tutorial' } }] },
          ],
        },
        {
          label: 'Learn',
          items: [{ label: 'Concepts', items: [{ autogenerate: { directory: 'concepts' } }] }],
        },
        {
          label: 'Do',
          items: [
            { label: 'Guides', items: [{ autogenerate: { directory: 'guides' } }] },
            { label: 'Recipes', items: [{ autogenerate: { directory: 'recipes' } }] },
            { label: 'Examples', items: [{ autogenerate: { directory: 'examples' } }] },
          ],
        },
        {
          label: 'Look up',
          items: [
            {
              label: 'Reference',
              items: [
                { label: 'CLI', link: '/reference/cli/' },
                { label: 'Config file', link: '/reference/config/' },
                { label: 'JSON contract', link: '/reference/json/' },
                { label: 'Adapters', link: '/reference/adapters/' },
                { label: 'Reusable workflows', link: '/reference/workflows/' },
                { label: 'Versions', link: '/reference/versions/' },
              ],
            },
            { label: 'Upgrade guides', items: [{ autogenerate: { directory: 'upgrade' } }] },
            { label: 'Changelog', link: '/changelog/' },
          ],
        },
        { label: 'For agents', items: [{ label: 'Agent skill', link: '/agent-skill/' }] },
      ],
    }),
  ],
});
