import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const MAX_CORE_GZIP_BYTES = 150 * 1024; // 150 kB per CONSTRAINTS.md
const ASSETS_DIR = join(process.cwd(), 'dist', 'assets');

let files;
try {
  files = readdirSync(ASSETS_DIR);
} catch (err) {
  console.error(`Cannot read ${ASSETS_DIR}. Run npm run build first.`, err);
  process.exit(1);
}

let totalCoreGzipBytes = 0;
const breakdown = [];

for (const file of files) {
  if (!file.endsWith('.js') && !file.endsWith('.css')) {
    continue;
  }
  // Exclude lazy-loaded WASM/HEIC/PDF/QR/OCR chunks loaded only on demand via dynamic import() or lazy Worker
  if (
    file.includes('heic-wasm') ||
    file.includes('wasm-bundle') ||
    file.includes('pdf-lazy') ||
    file.includes('jsqr-lazy') ||
    file.includes('ocr-lazy') ||
    file.includes('ocr.worker') ||
    file.includes('pii-patterns') ||
    file.includes('tesseract-core')
  ) {
    const rawSize = statSync(join(ASSETS_DIR, file)).size;
    breakdown.push({ file, gzipBytes: gzipSync(readFileSync(join(ASSETS_DIR, file))).length, rawBytes: rawSize, lazy: true });
    continue;
  }
  const buf = readFileSync(join(ASSETS_DIR, file));
  const gz = gzipSync(buf).length;
  totalCoreGzipBytes += gz;
  breakdown.push({ file, gzipBytes: gz, rawBytes: buf.length, lazy: false });
}

for (const item of breakdown) {
  const kb = (item.gzipBytes / 1024).toFixed(2);
  console.log(`  ${item.lazy ? '[lazy] ' : '[core] '}${item.file}: ${kb} kB gzip`);
}

const totalKb = (totalCoreGzipBytes / 1024).toFixed(2);
console.log(`Total Phase 1 core gzipped size: ${totalKb} kB (budget: 150.00 kB)`);

if (totalCoreGzipBytes > MAX_CORE_GZIP_BYTES) {
  console.error(`BUNDLE BUDGET EXCEEDED: ${totalCoreGzipBytes} > ${MAX_CORE_GZIP_BYTES} bytes`);
  process.exit(1);
}
