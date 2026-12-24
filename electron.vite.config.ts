import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    base: './',
    worker: { format: 'es' },
    assetsInclude: ['**/*.ttf'],
    plugins: [
      react(),
      {
        name: 'amadeus-content-security-policy',
        apply: 'build',
        transformIndexHtml() {
          return [
            {
              tag: 'meta',
              attrs: {
                'http-equiv': 'Content-Security-Policy',
                content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; font-src 'self' data:; img-src data:; base-uri 'none'; form-action 'none'",
              },
              injectTo: 'head-prepend',
            },
          ];
        },
      },
    ],
  },
});
