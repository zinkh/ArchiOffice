import { defineConfig } from 'vitest/config';
import { moduleAliases } from './scripts/moduleAliases.mjs';

export default defineConfig({
  resolve: {
    alias: moduleAliases(__dirname),
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'tests/**/*.test.ts', 'packages/archioffice-agents/tests/**/*.test.ts'],
  },
});
