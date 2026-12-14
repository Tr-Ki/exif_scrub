import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();

const SUPPRESSION_PATTERNS = [
  { name: 'ts-ignore', regex: /@ts-ignore/ },
  { name: 'ts-expect-error', regex: /@ts-expect-error/ },
  { name: 'eslint-disable', regex: /eslint-disable/ },
  { name: 'biome-ignore', regex: /biome-ignore/ },
  { name: 'istanbul-ignore', regex: /istanbul\s+ignore/ },
  { name: 'v8-ignore', regex: /v8\s+ignore/ },
  { name: 'nosemgrep', regex: /nosemgrep/ },
];

const STUB_PATTERNS = [
  { name: 'not-implemented-throw', regex: /throw\s+new\s+Error\(\s*['"]Not implemented/i },
  { name: 'todo-fixme', regex: /\b(?:TODO|FIXME)\b/ },
  { name: 'empty-catch', regex: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/ },
];

const TEST_WEAKEN_PATTERNS = [
  { name: 'test-skip', regex: /\b(?:it|test|describe)\.skip\s*\(/ },
  { name: 'test-only', regex: /\b(?:it|test|describe)\.only\s*\(/ },
];

const EXTERNAL_URL_PATTERN = /https?:\/\/[^\s'"`<>)]+/g;

const NON_CACHE_STORAGE_PATTERN = /\b(?:localStorage|sessionStorage|indexedDB)\b/;
const CACHE_OPEN_PATTERN = /\bcaches\.open\b/;

function walkFiles(dirPath, extensions) {
  const results = [];
  let entries;
  try {
    entries = readdirSync(dirPath);
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full, extensions));
    } else if (extensions.some((ext) => full.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

const violations = [];

const sourceFiles = [
  ...walkFiles(join(ROOT, 'src'), ['.ts', '.tsx', '.js', '.css']),
  join(ROOT, 'index.html'),
];
const publicFiles = walkFiles(join(ROOT, 'public'), ['.html', '.js', '.css', '.json', '_headers']);
const testFiles = walkFiles(join(ROOT, 'tests'), ['.ts', '.tsx', '.js', '.mjs']);

for (const file of sourceFiles) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const rel = relative(ROOT, file);

  for (const rule of [...SUPPRESSION_PATTERNS, ...STUB_PATTERNS]) {
    if (rule.regex.test(content)) {
      violations.push(`${rel}: forbidden pattern [${rule.name}]`);
    }
  }

  if (rel.startsWith('src')) {
    if (NON_CACHE_STORAGE_PATTERN.test(content)) {
      violations.push(`${rel}: forbidden browser storage API (localStorage/sessionStorage/indexedDB)`);
    }
    const isSwFile = rel === 'src/sw.ts' || rel === 'src\\sw.ts';
    if (!isSwFile && CACHE_OPEN_PATTERN.test(content)) {
      violations.push(`${rel}: forbidden caches.open outside src/sw.ts (EXC-001)`);
    }
  }

  const urls = content.match(EXTERNAL_URL_PATTERN);
  if (urls) {
    const isGeoMapFile = rel === 'src/core/geo-map.ts' || rel === 'src\\core\\geo-map.ts';
    const disallowed = isGeoMapFile
      ? urls.filter((url) => !/^https:\/\/www\.openstreetmap\.org(?:\/|\?|$)/.test(url))
      : urls;
    if (disallowed.length > 0) {
      violations.push(`${rel}: forbidden external URL(s) detected: ${disallowed.join(', ')}`);
    }
  }
}

for (const file of publicFiles) {
  const content = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  const urls = content.match(EXTERNAL_URL_PATTERN);
  if (urls) {
    const isGeoMapFile = rel === 'src/core/geo-map.ts' || rel === 'src\\core\\geo-map.ts';
    const disallowed = isGeoMapFile
      ? urls.filter((url) => !/^https:\/\/www\.openstreetmap\.org(?:\/|\?|$)/.test(url))
      : urls;
    if (disallowed.length > 0) {
      violations.push(`${rel}: forbidden external URL(s) detected: ${disallowed.join(', ')}`);
    }
  }
}

for (const file of testFiles) {
  const content = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  for (const rule of [...SUPPRESSION_PATTERNS, ...STUB_PATTERNS, ...TEST_WEAKEN_PATTERNS]) {
    if (rule.regex.test(content)) {
      violations.push(`${rel}: forbidden pattern [${rule.name}]`);
    }
  }
}

if (violations.length > 0) {
  console.error('FLOOR GUARD FAILED:');
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(`Floor guard passed (${sourceFiles.length} source files, ${testFiles.length} test files checked).`);
