import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const rootDir = import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname);
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          // Guarantee Digital Asset Links & PWA files are never stripped from dist/
          const publicDir = path.resolve(rootDir, 'public');
          const requiredPublicFiles = [
            path.join('.well-known', 'assetlinks.json'),
            '_redirects',
            '_headers',
            'robots.txt',
            'sitemap.xml',
            'manifest.webmanifest',
            'manifest.json',
            'sw.js',
            'offline.html',
            'pwa-192x192.png',
            'pwa-512x512.png',
            'pwa-maskable-512x512.png',
            'apple-touch-icon.png',
          ];
          if (fs.existsSync(distDir) && fs.existsSync(publicDir)) {
            for (const rel of requiredPublicFiles) {
              const from = path.resolve(publicDir, rel);
              const to = path.resolve(distDir, rel);
              if (fs.existsSync(from)) {
                fs.mkdirSync(path.dirname(to), {recursive: true});
                fs.copyFileSync(from, to);
              }
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname), '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/@supabase/')) {
              return 'vendor-supabase';
            }
            if (id.includes('node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var (or CONTROL_PLANE_PORT).
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true' && !process.env.CONTROL_PLANE_PORT,
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: (process.env.DISABLE_HMR === 'true' || Boolean(process.env.CONTROL_PLANE_PORT)) ? null : {},
    },
  };
});
