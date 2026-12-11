import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@storyweave/core': `${root}packages/core/src/index.ts`,
      '@storyweave/platform': `${root}packages/platform/src/index.ts`,
    },
  },
  test: {
    include: ['packages/*/tests/**/*.test.ts', 'apps/*/src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
