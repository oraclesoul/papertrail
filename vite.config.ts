import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { viteStaticCopy } from 'vite-plugin-static-copy';

export default defineConfig({
  plugins: [
    react(),
    viteStaticCopy({
      targets: [
        { src: 'node_modules/pdfjs-dist/cmaps/*', dest: 'pdf-assets/cmaps', rename: { stripBase: true } },
        { src: 'node_modules/pdfjs-dist/standard_fonts/*', dest: 'pdf-assets/standard_fonts', rename: { stripBase: true } },
        { src: 'node_modules/pdfjs-dist/wasm/*', dest: 'pdf-assets/wasm', rename: { stripBase: true } },
        { src: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded*.{mjs,wasm}', dest: 'ort', rename: { stripBase: true } },
      ],
    }),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: false,
      workbox: {
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        globPatterns: ['**/*.{js,mjs,css,html,wasm,woff,woff2,bcmap,ttf,pfb}'],
        globIgnores: ['ort/**', '**/ort-wasm*'],
        runtimeCaching: [{
          urlPattern: ({ url }) => url.pathname.includes('/ort/') || url.pathname.includes('ort-wasm'),
          handler: 'CacheFirst',
          options: { cacheName: 'papertrail-cpu-runtime' },
        }],
      },
    }),
  ],
});
