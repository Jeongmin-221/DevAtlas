import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@devatlas/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@devatlas/analyzer': path.resolve(__dirname, 'packages/analyzer/src/index.ts'),
      '@devatlas/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@devatlas/mcp': path.resolve(__dirname, 'packages/mcp/src/index.ts'),
      '@devatlas/server': path.resolve(__dirname, 'packages/server/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['packages/**/test/**/*.test.ts'],
    testTimeout: 20000,
  },
});
