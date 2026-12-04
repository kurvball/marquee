import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader, i18nLoader } from '@astrojs/starlight/loaders';
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema';

export const PAGE_TYPES = [
  'overview',
  'get-started',
  'tutorial',
  'concepts',
  'guides',
  'recipes',
  'reference',
  'examples',
  'upgrade',
  'changelog',
] as const;

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: z.object({ type: z.enum(PAGE_TYPES), description: z.string().min(1) }),
    }),
  }),
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
};
