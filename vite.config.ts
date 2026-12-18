// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function offlineServiceWorkerPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'tqs-offline-sw',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir || 'dist';
    },
    closeBundle() {
      const distRoot = path.resolve(outDir);
      if (!fs.existsSync(distRoot)) return;

      const precache = new Set<string>();
      for (const staticFile of ['favicon.svg', 'site.webmanifest', 'icon-192.png', 'icon-512.png']) {
        if (fs.existsSync(path.join(distRoot, staticFile))) {
          precache.add(`/${staticFile}`);
        }
      }

      const assetsDir = path.join(distRoot, 'assets');
      if (fs.existsSync(assetsDir)) {
        for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          // Precache modern bundles + woff2 fonts (~1.5 MB total); skip legacy woff/ttf to save bandwidth
          if (/\.(?:js|css|woff2)$/i.test(entry.name)) {
            precache.add(`/assets/${entry.name}`);
          }
        }
      }

      const precacheList = Array.from(precache).sort();
      const hash = createHash('sha256');
      hash.update(JSON.stringify(precacheList));
      for (const keyFile of ['index.html', 'site.webmanifest']) {
        const full = path.join(distRoot, keyFile);
        if (fs.existsSync(full)) hash.update(fs.readFileSync(full));
      }
      const version = hash.digest('hex').slice(0, 12);
      const cacheName = `tqs-quiz-cache-${version}`;

      const swSource = `// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Auto-generated lightweight offline Service Worker (zero runtime dependencies).

const CACHE_NAME = ${JSON.stringify(cacheName)};
const CACHE_PREFIX = 'tqs-quiz-cache-';
const PRECACHE_URLS = ${JSON.stringify(precacheList, null, 2)};
const OFFLINE_SPA_ROUTES = new Set(['/', '/soan', '/soan/', '/offline', '/offline/', '/vao', '/vao/', '/join', '/join/']);
const STATIC_SHELL_FILES = new Set(['/favicon.svg', '/site.webmanifest', '/icon-192.png', '/icon-512.png']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(PRECACHE_URLS);
        // Only cache '/' when it responds 200 without redirect (never cache /login redirects under '/')
        try {
          const rootRes = await fetch('/', { redirect: 'manual', credentials: 'same-origin' });
          if (rootRes.ok && !rootRes.redirected && rootRes.type === 'basic') {
            await cache.put('/', rootRes);
          }
        } catch {
          // Ignore offline install error for root HTML
        }
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const p = url.pathname;
  // Never intercept live APIs, WebSockets, live room routes, auth gate, SW itself, or SEO control files
  if (
    p.startsWith('/api/') ||
    p.startsWith('/ws/') ||
    p.startsWith('/phong/') ||
    p === '/login' ||
    p === '/login/' ||
    p.startsWith('/auth/') ||
    p === '/sw.js' ||
    p === '/robots.txt' ||
    p === '/sitemap.xml' ||
    p === '/index.html'
  ) {
    return;
  }

  // Known offline-capable SPA navigations: network-first, fall back to cached '/' shell
  if (req.mode === 'navigate') {
    if (!OFFLINE_SPA_ROUTES.has(p)) return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !res.redirected && res.type === 'basic' && p === '/') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match('/');
          return (
            cached ||
            new Response('Đang ngoại tuyến — vui lòng mở lại trang khi có kết nối mạng.', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        }),
    );
    return;
  }

  // Vite content-hashed immutable assets + small static shell files: cache-first
  if (p.startsWith('/assets/') || STATIC_SHELL_FILES.has(p)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      }),
    );
  }
});
`;
      fs.writeFileSync(path.join(distRoot, 'sw.js'), swSource, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), offlineServiceWorkerPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    assetsInlineLimit: 4096,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          katex: ['katex'],
          spreadsheet: ['read-excel-file', 'write-excel-file/browser'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/ws': {
        target: 'ws://127.0.0.1:8787',
        ws: true,
      },
    },
  },
});
