import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {
  buildServiceWorkerSource,
  computePrecacheVersion,
} from './src/services/swGenerator.ts';

function offlineServiceWorkerPlugin(basePath: string): Plugin {
  return {
    name: 'topgantt-offline-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
      const staticFiles = [
        normalizedBase,
        `${normalizedBase}index.html`,
        `${normalizedBase}manifest.webmanifest`,
        `${normalizedBase}icon.svg`,
        `${normalizedBase}icon-192.png`,
        `${normalizedBase}icon-512.png`,
        `${normalizedBase}privacy.html`,
      ];
      const bundleFiles = Object.keys(bundle)
        .filter((file) => !file.endsWith('.map'))
        .map((file) => `${normalizedBase}${file}`);
      const precacheUrls = [...staticFiles, ...bundleFiles];
      const version = computePrecacheVersion(precacheUrls);

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: buildServiceWorkerSource(normalizedBase, precacheUrls, version),
      });
    },
  };
}

export default defineConfig({
  base: '/TopGantt/',
  plugins: [react(), tailwindcss(), offlineServiceWorkerPlugin('/TopGantt/')],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/zod/') || id.includes('node_modules/dexie/')) {
            return 'data-vendor';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
