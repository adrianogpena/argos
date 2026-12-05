import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'core', include: ['packages/core/test/**/*.test.ts'] } },
      { test: { name: 'db', include: ['packages/db/test/**/*.test.ts'] } },
      { test: { name: 'migrate', include: ['packages/migrate/test/**/*.test.ts'] } },
      { test: { name: 'api', include: ['packages/api/test/**/*.test.ts'] } },
      { test: { name: 'cli', include: ['packages/cli/test/**/*.test.ts'] } },
      { test: { name: 'parity', include: ['packages/core/parity/**/*.test.ts'] } },
      'packages/web',
    ],
  },
});
