import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import preact from '@preact/preset-vite';
import esbuild from 'esbuild';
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
  if (
    id.includes('node_modules/preact') ||
    id.includes('node_modules\\preact') ||
    id.includes('commonjsHelpers') ||
    id.includes('preload-helper') ||
    id.includes('src/core/filename.ts') ||
    id.includes('src\\core\\filename.ts') ||
    id.includes('src/core/format.ts') ||
    id.includes('src\\core\\format.ts') ||
    id.includes('src/core/pdf-detect.ts') ||
    id.includes('src\\core\\pdf-detect.ts') ||
    id.includes('src/core/limits.ts') ||
    id.includes('src\\core\\limits.ts')
  ) {
    return 'runtime-helpers';
  }
  if (id.includes('libheif-js')) {
    return 'heic-wasm';
  }
  if (
    id.includes('pdf-lib') ||
    id.includes('@pdf-lib') ||
    id.includes('pako') ||
    id.endsWith('/core/pdf.ts') ||
    id.endsWith('\\core\\pdf.ts')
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
  if (
    id.includes('src/data/natural-earth-atlas.json') ||
    id.includes('src\\data\\natural-earth-atlas.json') ||
    id.includes('src/core/geo-map.ts') ||
    id.includes('src\\core\\geo-map.ts') ||
    id.includes('src/ui/components/OfflineLocationMap.tsx') ||
    id.includes('src\\ui\\components\\OfflineLocationMap.tsx')
  ) {
    return 'offline-map-lazy';
  }
  return undefined;
}

const LAZY_CHUNK_PREFIXES = ['ocr-lazy', 'ocr.worker', 'heic-wasm', 'wasm-bundle', 'pdf-lazy', 'jsqr-lazy', 'offline-map-lazy'];

function pwaServiceWorkerPlugin(): Plugin {
  return {
    name: 'exif-scrub-pwa-sw',
    apply: 'build',
    writeBundle(options, bundle) {
      if (!('index.html' in bundle)) {
        return;
      }
      const outDir = options.dir ?? join(process.cwd(), 'dist');
      const assetFiles = readdirSync(join(outDir, 'assets')).filter(
        (file) =>
          (file.endsWith('.js') || file.endsWith('.css')) &&
          !LAZY_CHUNK_PREFIXES.some((prefix) => file.includes(prefix)),
      );
      const precacheUrls = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', ...assetFiles.map((f) => `/assets/${f}`)];
      const versionHash = createHash('sha256').update(precacheUrls.join('|')).digest('hex').slice(0, 12);

      esbuild.buildSync({
        entryPoints: [join(process.cwd(), 'src', 'sw.ts')],
        outfile: join(outDir, 'sw.js'),
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'es2022',
        define: {
          __EXIF_SCRUB_CACHE_NAME__: JSON.stringify(`exif-scrub-static-${versionHash}`),
          __EXIF_SCRUB_PRECACHE__: JSON.stringify(precacheUrls),
        },
      });
    },
  };
}

export default defineConfig({
  plugins: [
    preact(),
    localTessdataPlugin(),
    pwaServiceWorkerPlugin(),
    {
      name: 'exif-scrub-dev-csp-relax',
      transformIndexHtml(html, ctx) {
        if (!ctx.server) {
          return html;
        }
        // Only during local Vite HMR dev server: allow ws/http localhost HMR & inline preamble.
        // Production build & `vite preview` retain the strict meta CSP unchanged.
        return html.replace(
          /(http-equiv="Content-Security-Policy"\s+content=")[^"]*(")/,
          `$1default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'$2`,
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
    modulePreload: false,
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
