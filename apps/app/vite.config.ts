import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const workspaceRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@storyweave/core': `${workspaceRoot}packages/core/src/index.ts`,
      '@storyweave/platform': `${workspaceRoot}packages/platform/src/index.ts`,
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
