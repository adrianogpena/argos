import { defineConfig } from '@playwright/test';

const channel = process.env.E2E_CHANNEL;
const server = (port: number, mode: string) => ({
  command: `node packages/web/dev/mock-server.mjs ${port} ${mode}`,
  url: `http://localhost:${port}/api/ping`,
  reuseExistingServer: !process.env.CI,
});

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  use: { viewport: { width: 412, height: 915 }, ...(channel ? { channel } : {}) },
  webServer: [server(4173, 'mirror'), server(4174, 'live')],
});
