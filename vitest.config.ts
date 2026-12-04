import { fileURLToPath } from 'node:url';
import { defineProject } from 'vitest/config';

export default defineProject({
  resolve: {
    alias: { '@kurvball/marquee': fileURLToPath(new URL('./src/index.ts', import.meta.url)) },
  },
  test: {
    name: '@kurvball/marquee',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
