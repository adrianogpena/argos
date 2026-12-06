import { readFileSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string };

/** Serve e publica data/public/metro/net.json (dado público do Metro) em /gtfs/metro/net.json. */
const metroNet = (): Plugin => {
  const file = new URL('../../data/public/metro/net.json', import.meta.url);
  return {
    name: 'argos-metro-net',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'gtfs/metro/net.json', source: readFileSync(file, 'utf8') });
    },
    configureServer(server) {
      server.middlewares.use('/gtfs/metro/net.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(readFileSync(file));
      });
    },
  };
};

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '2.0.0-dev'),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  plugins: [
    svelte(),
    metroNet(),
    ...(process.env.VITEST ? [svelteTesting()] : []),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Argos',
        short_name: 'Argos',
        description: 'Painel pessoal: transporte, carro e gastos.',
        lang: 'pt-BR',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#101316',
        theme_color: '#101316',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      injectManifest: { globPatterns: ['**/*.{js,css,html,woff2,svg,png,webmanifest}'], globIgnores: ['ocr/**'] },
    }),
  ],
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  ...(process.env.VITEST ? { resolve: { conditions: ['browser'] } } : {}),
  build: { target: 'es2023', sourcemap: false, manifest: true },
  test: {
    name: 'web',
    environment: 'jsdom',
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
  },
});
