import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import preact from '@preact/preset-vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const VIRTUAL_TESSDATA: Record<string, string> = {
  'virtual:ocr-wasm': join(
    process.cwd(),
    'node_modules',
    'tesseract.js-core',
    'tesseract-core-lstm.wasm',
  ),
  'virtual:tessdata-vie': join(
    process.cwd(),
    'node_modules',
    '@tesseract.js-data',
    'vie',
    '4.0.0_best_int',
    'vie.traineddata.gz',
  ),
  'virtual:tessdata-eng': join(
    process.cwd(),
    'node_modules',
    '@tesseract.js-data',
    'eng',
    '4.0.0_best_int',
    'eng.traineddata.gz',
  ),
};

function localTessdataPlugin(): Plugin {
  return {
    name: 'exif-scrub-local-tessdata',
    resolveId(id) {
      if (id in VIRTUAL_TESSDATA) {
        return `\0${id}`;
      }
      return null;
    },
    load(id) {
      const cleanId = id.startsWith('\0') ? id.slice(1) : id;
      const filePath = VIRTUAL_TESSDATA[cleanId];
      if (!filePath) {
        return null;
      }
      const b64 = readFileSync(filePath).toString('base64');
      return `const B64 = ${JSON.stringify(b64)};
export default function getCompressedTrainedData() {
  const bin = atob(B64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}`;
    },
  };
}

function splitManualChunks(id: string): string | undefined {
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
  if (id.includes('jsqr')) {
    return 'jsqr-lazy';
  }
  if (id.includes('virtual:ocr-wasm')) {
    return 'ocr-lazy-wasm';
  }
  if (id.includes('tesseract.js-core')) {
    return 'ocr-lazy-core';
  }
  if (id.includes('virtual:tessdata-vie')) {
    return 'ocr-lazy-vie';
  }
  if (id.includes('virtual:tessdata-eng')) {
    return 'ocr-lazy-eng';
  }
  return undefined;
}

export default defineConfig({
  plugins: [
    preact(),
    localTessdataPlugin(),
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
    plugins: () => [localTessdataPlugin()],
    rollupOptions: {
      output: {
        manualChunks: splitManualChunks,
      },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: splitManualChunks,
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
