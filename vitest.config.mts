import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Next.js compiles JSX the same way, so pages need no React import.
  esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': path.resolve(__dirname) } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
