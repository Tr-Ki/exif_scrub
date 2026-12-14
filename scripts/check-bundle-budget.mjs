import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const MAX_CORE_GZIP_BYTES = 150 * 1024; // 150.00 kB
const MAX_OCR_GZIP_BYTES = 7 * 1024 * 1024; // 7.00 MB (7168 kB)
const MAX_PDF_GZIP_BYTES = 400 * 1024; // 400.00 kB
const MAX_QR_GZIP_BYTES = 60 * 1024; // 60.00 kB
const MAX_HEIC_GZIP_BYTES = 800 * 1024; // 800.00 kB per runtime load
const MAX_MAP_GZIP_BYTES = 400 * 1024; // 400.00 kB

const ASSETS_DIR = join(process.cwd(), 'dist', 'assets');

let files;
try {
  files = readdirSync(ASSETS_DIR);
} catch (err) {
  console.error(`Cannot read ${ASSETS_DIR}. Run npm run build first.`, err);
  process.exit(1);
}

let totalCoreGzipBytes = 0;
let ocrTotalGzipBytes = 0;
let pdfTotalGzipBytes = 0;
let qrTotalGzipBytes = 0;
let heicTotalGzipBytes = 0;
let heicMaxSingleGzipBytes = 0;
let mapTotalGzipBytes = 0;
const breakdown = [];

function classifyLazyGroup(file) {
  if (
    file.includes('ocr-lazy') ||
    file.includes('ocr.worker') ||
    file.includes('pii-patterns') ||
    file.includes('tesseract-core')
  ) {
    return 'ocr';
  }
  if (file.includes('pdf-lazy')) {
    return 'pdf';
  }
  if (file.includes('jsqr-lazy')) {
    return 'qr';
  }
  if (file.includes('heic-wasm') || file.includes('wasm-bundle')) {
    return 'heic';
  }
  if (file.includes('offline-map-lazy')) {
    return 'map';
  }
  return null;
}

for (const file of files) {
  if (!file.endsWith('.js') && !file.endsWith('.css')) {
    continue;
  }
  const fullPath = join(ASSETS_DIR, file);
  const buf = readFileSync(fullPath);
  const rawBytes = statSync(fullPath).size;
  const gz = gzipSync(buf).length;
  const group = classifyLazyGroup(file);

  if (group) {
    breakdown.push({ file, gzipBytes: gz, rawBytes, lazy: true, group });
    if (group === 'ocr') ocrTotalGzipBytes += gz;
    else if (group === 'pdf') pdfTotalGzipBytes += gz;
    else if (group === 'qr') qrTotalGzipBytes += gz;
    else if (group === 'map') mapTotalGzipBytes += gz;
    else if (group === 'heic') {
      heicTotalGzipBytes += gz;
      heicMaxSingleGzipBytes = Math.max(heicMaxSingleGzipBytes, gz);
    }
    continue;
  }

  totalCoreGzipBytes += gz;
  breakdown.push({ file, gzipBytes: gz, rawBytes, lazy: false, group: 'core' });
}

for (const item of breakdown) {
  const kb = (item.gzipBytes / 1024).toFixed(2);
  console.log(`  ${item.lazy ? `[lazy:${item.group}] ` : '[core] '}${item.file}: ${kb} kB gzip`);
}

console.log(`Total core gzipped size: ${(totalCoreGzipBytes / 1024).toFixed(2)} kB (budget: 150.00 kB)`);
console.log(`Lazy OCR total gzipped size: ${(ocrTotalGzipBytes / 1024).toFixed(2)} kB (cap: 7168.00 kB / 7 MB)`);
console.log(`Lazy PDF total gzipped size: ${(pdfTotalGzipBytes / 1024).toFixed(2)} kB (cap: 400.00 kB)`);
console.log(`Lazy QR total gzipped size: ${(qrTotalGzipBytes / 1024).toFixed(2)} kB (cap: 60.00 kB)`);
console.log(
  `Lazy HEIC max single-context gzipped size: ${(heicMaxSingleGzipBytes / 1024).toFixed(2)} kB (cap: 800.00 kB; combined worker+main on disk: ${(heicTotalGzipBytes / 1024).toFixed(2)} kB)`,
);
console.log(`Lazy Offline Map total gzipped size: ${(mapTotalGzipBytes / 1024).toFixed(2)} kB (cap: 400.00 kB)`);

const failures = [];
if (totalCoreGzipBytes > MAX_CORE_GZIP_BYTES) {
  failures.push(`Core bundle exceeded: ${totalCoreGzipBytes} > ${MAX_CORE_GZIP_BYTES} bytes`);
}
if (ocrTotalGzipBytes > MAX_OCR_GZIP_BYTES) {
  failures.push(`Lazy OCR bundle exceeded: ${ocrTotalGzipBytes} > ${MAX_OCR_GZIP_BYTES} bytes`);
}
if (pdfTotalGzipBytes > MAX_PDF_GZIP_BYTES) {
  failures.push(`Lazy PDF bundle exceeded: ${pdfTotalGzipBytes} > ${MAX_PDF_GZIP_BYTES} bytes`);
}
if (qrTotalGzipBytes > MAX_QR_GZIP_BYTES) {
  failures.push(`Lazy QR bundle exceeded: ${qrTotalGzipBytes} > ${MAX_QR_GZIP_BYTES} bytes`);
}
if (heicMaxSingleGzipBytes > MAX_HEIC_GZIP_BYTES) {
  failures.push(`Lazy HEIC single-context chunk exceeded: ${heicMaxSingleGzipBytes} > ${MAX_HEIC_GZIP_BYTES} bytes`);
}
if (mapTotalGzipBytes > MAX_MAP_GZIP_BYTES) {
  failures.push(`Lazy Offline Map bundle exceeded: ${mapTotalGzipBytes} > ${MAX_MAP_GZIP_BYTES} bytes`);
}

if (failures.length > 0) {
  for (const f of failures) {
    console.error(`BUNDLE BUDGET EXCEEDED: ${f}`);
  }
  process.exit(1);
}
