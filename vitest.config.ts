import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'core', include: ['packages/core/test/**/*.test.ts'] } },
      { test: { name: 'db', include: ['packages/db/test/**/*.test.ts'] } },
      { test: { name: 'migrate', include: ['packages/migrate/test/**/*.test.ts'] } },
      { test: { name: 'api', include: ['packages/api/test/**/*.test.ts'] } },
      { test: { name: 'worker', include: ['packages/worker/test/**/*.test.ts'] } },
      { test: { name: 'cli', include: ['packages/cli/test/**/*.test.ts'] } },
      { test: { name: 'functions', include: ['functions/test/**/*.test.ts'] } },
      { test: { name: 'parity', include: ['packages/core/parity/**/*.test.ts'] } },
      'packages/web',
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/core/src/**', 'packages/api/src/**', 'packages/migrate/src/**', 'packages/web/src/**'],
      exclude: ['packages/migrate/src/cli.ts', 'packages/web/src/main.ts', 'packages/web/src/sw.ts'],
      thresholds: {
        'packages/core/src/**': { lines: 90 },
        'packages/api/src/**': { lines: 80 },
        'packages/migrate/src/**': { lines: 85 },
        'packages/web/src/**': { lines: 60 },
      },
    },
  },
});
