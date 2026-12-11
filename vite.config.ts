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
        `${normalizedBase}terms.html`,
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

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://www.googleapis.com https://accounts.google.com",
  "frame-src https://accounts.google.com",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

function productionCspPlugin(): Plugin {
  return {
    name: 'topgantt-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return {
        html,
        tags: [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: PRODUCTION_CSP,
            },
            injectTo: 'head-prepend',
          },
        ],
      };
    },
  };
}

export default defineConfig({
  base: '/TopGantt/',
  plugins: [
    react(),
    tailwindcss(),
    productionCspPlugin(),
    offlineServiceWorkerPlugin('/TopGantt/'),
  ],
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
