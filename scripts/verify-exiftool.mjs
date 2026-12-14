import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { ExifTool } from 'exiftool-vendored';

const SENSITIVE_TAG_PATTERNS = [
  /^GPS/i,
  /^Make$/i,
  /^Model$/i,
  /SerialNumber/i,
  /^Artist$/i,
  /^Creator/i,
  /^By-?line$/i,
  /^Software$/i,
  /^DateTimeOriginal$/i,
  /^CreateDate$/i,
  /^ModifyDate$/i,
  /^Comment$/i,
  /^ThumbnailImage$/i,
  /^XMP/i,
  /^IPTC/i,
  /^Author$/i,
  /^Title$/i,
  /^Subject$/i,
  /^Keywords$/i,
];

function findSensitiveTags(tags) {
  const hits = [];
  for (const [key, value] of Object.entries(tags)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    if (SENSITIVE_TAG_PATTERNS.some((pat) => pat.test(key))) {
      hits.push(`${key}=${JSON.stringify(value)}`);
    }
  }
  return hits;
}

const workDir = mkdtempSync(join(tmpdir(), 'exif-scrub-exiftool-'));
const bundleFile = join(workDir, 'verify-bundle.mjs');
const exiftool = new ExifTool({ taskTimeoutMillis: 15000 });

try {
  // Bundle TypeScript core + synthetic fixture generator into temp ESM for Node execution
  await esbuild.build({
    stdin: {
      contents: `
        export { cleanImageBuffer } from './src/core/clean.ts';
        export { cleanPdfBuffer } from './src/core/pdf.ts';
        export { createSyntheticJpeg, createSyntheticPng, createSyntheticWebp } from './tests/fixtures/generate-fixtures.ts';
        export { createSyntheticDirtyPdf } from './tests/fixtures/generate-pdf-fixtures.ts';
      `,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['libheif-js/*'],
    outfile: bundleFile,
  });

  const mod = await import(pathToFileURL(bundleFile).href);

  const cases = [
    {
      name: 'jpeg-icc-stripped-hostile',
      ext: 'jpg',
      input: mod.createSyntheticJpeg({
        orientation: 1,
        includeThumbnail: true,
        includeIcc: true,
        includeApp11C2pa: true,
        includeUnknownApp: true,
        includeJfifThumbnail: true,
        includeTrailingJpegWithExif: true,
      }),
      options: { stripIccProfile: true },
    },
    {
      name: 'jpeg-icc-kept',
      ext: 'jpg',
      input: mod.createSyntheticJpeg({ orientation: 1, includeThumbnail: true, includeIcc: true }),
      options: { stripIccProfile: false },
    },
    {
      name: 'png-stripped-hostile',
      ext: 'png',
      input: mod.createSyntheticPng({
        includeIcc: true,
        includeUnknownAncillary: true,
        includeTrailingBytes: true,
      }),
      options: { stripIccProfile: true },
    },
    {
      name: 'webp-stripped-hostile',
      ext: 'webp',
      input: mod.createSyntheticWebp({
        includeIcc: true,
        includeUnknownChunk: true,
        includeTrailingBytes: true,
      }),
      options: { stripIccProfile: true },
    },
    {
      name: 'pdf-stripped-hostile',
      ext: 'pdf',
      input: await mod.createSyntheticDirtyPdf(),
      options: { stripIccProfile: true },
      isPdf: true,
    },
  ];

  for (const tc of cases) {
    const inPath = join(workDir, `${tc.name}-in.${tc.ext}`);
    const outPath = join(workDir, `${tc.name}-out.${tc.ext}`);
    writeFileSync(inPath, tc.input);

    // Calibration: prove exiftool detects sensitive metadata in the uncleaned input
    const beforeTags = await exiftool.read(inPath);
    const beforeHits = findSensitiveTags(beforeTags);
    if (beforeHits.length === 0) {
      throw new Error(`[${tc.name}] Calibration failed: exiftool found 0 sensitive tags in synthetic input`);
    }

    const result = tc.isPdf ? await mod.cleanPdfBuffer(tc.input) : await mod.cleanImageBuffer(tc.input, tc.options);
    if (!result.ok) {
      throw new Error(`[${tc.name}] cleanImageBuffer failed: ${result.code} ${result.detail}`);
    }
    writeFileSync(outPath, result.data);

    const afterTags = await exiftool.read(outPath);
    if (afterTags.errors && afterTags.errors.length > 0) {
      throw new Error(`[${tc.name}] exiftool reported errors on cleaned output: ${afterTags.errors.join('; ')}`);
    }

    const afterHits = findSensitiveTags(afterTags);
    if (afterHits.length > 0) {
      throw new Error(`[${tc.name}] Sensitive metadata leaked in cleaned output: ${afterHits.join(', ')}`);
    }

    console.log(
      `PASS [${tc.name}]: input had ${beforeHits.length} sensitive tags -> output has 0 sensitive tags (${result.data.byteLength} bytes)`,
    );
  }
} finally {
  await exiftool.end();
  rmSync(workDir, { recursive: true, force: true });
}
