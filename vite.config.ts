import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    preact(),
    {
      name: 'exif-scrub-dev-csp-relax',
      transformIndexHtml(html, ctx) {
        if (!ctx.server) {
          return html;
        }
        // Only during local Vite HMR dev server: allow ws/http localhost HMR & inline preamble.
        // Production build & `vite preview` retain the strict meta CSP unchanged.
        return html.replace(
          /content="[^"]*"/,
          `content="default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"`,
        );
      },
    },
  ],
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('libheif-js')) {
            return 'heic-wasm';
          }
          if (
            id.includes('pdf-lib') ||
            id.includes('@pdf-lib') ||
            id.includes('pako') ||
            id.includes('src/core/pdf.ts') ||
            id.includes('src\\core\\pdf.ts')
          ) {
            return 'pdf-lazy';
          }
          return undefined;
        },
      },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('libheif-js')) {
            return 'heic-wasm';
          }
          if (
            id.includes('pdf-lib') ||
            id.includes('@pdf-lib') ||
            id.includes('pako') ||
            id.includes('src/core/pdf.ts') ||
            id.includes('src\\core\\pdf.ts')
          ) {
            return 'pdf-lazy';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/core/**/*.ts', 'src/workers/**/*.ts'],
      thresholds: {
        'src/core/**/*.ts': {
          lines: 80,
          functions: 80,
          statements: 80,
        },
      },
    },
  },
});
