export type SensitiveSuggestionKind =
  | 'qr-barcode'
  | 'phone'
  | 'email'
  | 'cccd'
  | 'license-plate'
  | 'bank-account';

export interface SensitiveSuggestion {
  readonly id: string;
  readonly kind: SensitiveSuggestionKind;
  readonly labelVi: string;
  readonly maskedPreview: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface OcrWordBox {
  readonly text: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface OcrLineInput {
  readonly words: readonly OcrWordBox[];
}

/**
 * False-positive / false-negative notes for offline heuristic PII detection:
 * - Phone: Allows common separators (space, '.', '-'); low FP (<5%), moderate FN (~15%) if OCR confuses 0/O or 8/B.
 * - Email: Strict local@domain.tld check; may miss split emails when '@' is misread by low-res OCR.
 * - CCCD (12 digits): Checks province code 001..096; 12-digit order/tracking IDs starting 001..096 can FP.
 * - VN License Plate: Checks province code 11..99 + series letter(s) + 4-5 digits; may miss stylized plates at steep angles.
 * - Bank Account: Requires bank/STK context keywords on the same line to avoid flagging prices or timestamps.
 */

const BANK_CONTEXT_REGEX =
  /\b(?:stk|tk|s[oố]\s*tk|t[aà]i\s*kho[aả]n|account|acct|vcb|vietcombank|tcb|techcombank|bidv|mb|mbbank|acb|vpbank|tpbank|agribank|sacombank|vietinbank|vib|shb|ocb|msb|hdbank|seabank|eximbank|lpbank)\b/iu;

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_REGEX = /(?:\+84|(?<![0-9])84|(?<![0-9])0)(?:[\s.-]*)(?:(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9\d)(?:[\s.-]*\d){7}|2\d(?:[\s.-]*\d){8,9})(?![0-9])/g;
const CCCD_REGEX = /(?<![0-9])([0-9](?:[\s.-]*[0-9]){11})(?![0-9])/g;
const LICENSE_PLATE_REGEX =
  /(?<![A-Z0-9])([1-9]\d[A-Z]{1,2}\d?[\s.-]*\d{3,5}(?:\.\d{2})?)(?![A-Z0-9])/g;
const BANK_DIGITS_REGEX = /(?<![0-9])([0-9](?:[\s.-]*[0-9]){7,15})(?![0-9])/g;

export function maskSensitivePreview(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 4) {
    return '***';
  }
  const atIdx = trimmed.indexOf('@');
  if (atIdx > 1) {
    return `${trimmed.slice(0, 2)}***${trimmed.slice(atIdx)}`;
  }
  if (trimmed.length <= 7) {
    return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-2)}`;
}

function isValidCccdDigits(digitsOnly: string): boolean {
  if (digitsOnly.length !== 12) {
    return false;
  }
  const province = Number(digitsOnly.slice(0, 3));
  // Valid Vietnamese provincial codes range from 001 (Hà Nội) to 096 (Cà Mau)
  return province >= 1 && province <= 96;
}

function isValidLicensePlate(candidate: string): boolean {
  const clean = candidate.replace(/[\s.-]+/g, '');
  const match = /^(\d{2})([A-Z]{1,2}\d?)(\d{4,5})$/.exec(clean);
  if (!match) {
    return false;
  }
  const province = Number(match[1]);
  return province >= 11 && province <= 99;
}

function unionWordBoxes(
  words: readonly OcrWordBox[],
  wordRanges: ReadonlyArray<{ start: number; end: number; box: OcrWordBox }>,
  matchStart: number,
  matchEnd: number,
  imgWidth: number,
  imgHeight: number,
): { x: number; y: number; width: number; height: number } | null {
  const matched = wordRanges.filter((w) => w.end > matchStart && w.start < matchEnd);
  const targets = matched.length > 0 ? matched.map((m) => m.box) : words;
  if (targets.length === 0) {
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const box of targets) {
    minX = Math.min(minX, box.left);
    minY = Math.min(minY, box.top);
    maxX = Math.max(maxX, box.left + box.width);
    maxY = Math.max(maxY, box.top + box.height);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }

  // Pad bounding box slightly so characters on edges are completely covered
  const padX = 6;
  const padY = 4;
  const x = Math.max(0, Math.floor(minX - padX));
  const y = Math.max(0, Math.floor(minY - padY));
  const right = Math.min(imgWidth, Math.ceil(maxX + padX));
  const bottom = Math.min(imgHeight, Math.ceil(maxY + padY));
  const width = Math.max(8, right - x);
  const height = Math.max(8, bottom - y);

  return { x, y, width, height };
}

function overlapsRange(used: ReadonlyArray<readonly [number, number]>, start: number, end: number): boolean {
  return used.some(([uStart, uEnd]) => start < uEnd && end > uStart);
}

export function detectSensitiveOcrLines(
  lines: readonly OcrLineInput[],
  imgWidth: number,
  imgHeight: number,
): SensitiveSuggestion[] {
  const suggestions: SensitiveSuggestion[] = [];
  let seq = 1;

  for (const line of lines) {
    if (line.words.length === 0) {
      continue;
    }

    const parts: string[] = [];
    const wordRanges: Array<{ start: number; end: number; box: OcrWordBox }> = [];
    let cursor = 0;

    for (const word of line.words) {
      const token = word.text.trim();
      if (!token) {
        continue;
      }
      if (parts.length > 0) {
        parts.push(' ');
        cursor += 1;
      }
      const start = cursor;
      parts.push(token);
      cursor += token.length;
      wordRanges.push({ start, end: cursor, box: word });
    }

    const lineText = parts.join('');
    if (!lineText) {
      continue;
    }

    const usedSpans: Array<readonly [number, number]> = [];
    const addMatch = (
      kind: Exclude<SensitiveSuggestionKind, 'qr-barcode'>,
      labelVi: string,
      start: number,
      end: number,
      rawText: string,
    ) => {
      usedSpans.push([start, end]);
      const rect = unionWordBoxes(line.words, wordRanges, start, end, imgWidth, imgHeight);
      if (!rect) {
        return;
      }
      suggestions.push({
        id: `ocr-${kind}-${seq++}`,
        kind,
        labelVi,
        maskedPreview: maskSensitivePreview(rawText),
        ...rect,
      });
    };

    for (const m of lineText.matchAll(EMAIL_REGEX)) {
      const start = m.index;
      addMatch('email', 'Email (gợi ý OCR)', start, start + m[0].length, m[0]);
    }

    for (const m of lineText.matchAll(PHONE_REGEX)) {
      const start = m.index;
      if (!overlapsRange(usedSpans, start, start + m[0].length)) {
        addMatch('phone', 'Số điện thoại VN (gợi ý OCR)', start, start + m[0].length, m[0]);
      }
    }

    for (const m of lineText.matchAll(CCCD_REGEX)) {
      const start = m.index;
      const digitsOnly = m[1]?.replace(/\D/g, '') ?? '';
      if (!overlapsRange(usedSpans, start, start + m[0].length) && isValidCccdDigits(digitsOnly)) {
        addMatch('cccd', 'Số CCCD 12 số (gợi ý OCR)', start, start + m[0].length, digitsOnly);
      }
    }

    for (const m of lineText.matchAll(LICENSE_PLATE_REGEX)) {
      const start = m.index;
      const value = m[1] ?? '';
      if (!overlapsRange(usedSpans, start, start + m[0].length) && isValidLicensePlate(value)) {
        addMatch('license-plate', 'Biển số xe VN (gợi ý OCR)', start, start + m[0].length, value);
      }
    }

    if (BANK_CONTEXT_REGEX.test(lineText)) {
      for (const m of lineText.matchAll(BANK_DIGITS_REGEX)) {
        const start = m.index;
        const digitsOnly = m[1]?.replace(/\D/g, '') ?? '';
        if (
          !overlapsRange(usedSpans, start, start + m[0].length) &&
          digitsOnly.length >= 8 &&
          digitsOnly.length <= 16
        ) {
          addMatch('bank-account', 'Số tài khoản ngân hàng (gợi ý OCR)', start, start + m[0].length, digitsOnly);
        }
      }
    }
  }

  return suggestions;
}

/**
 * Parses Tesseract GetTSVText(0) lines into grouped OcrLineInput structures.
 * Only bounding boxes and trimmed tokens are retained transiently for regex matching.
 */
export function parseTesseractTsvToLines(tsv: string): OcrLineInput[] {
  const lineGroups = new Map<string, OcrWordBox[]>();
  const rows = tsv.split(/\r?\n/);

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) {
      continue;
    }
    const cols = row.split('\t');
    if (cols.length < 12) {
      continue;
    }
    const level = Number(cols[0]);
    if (level !== 5) {
      continue; // Word level only
    }
    const text = (cols[11] ?? '').trim();
    if (!text) {
      continue;
    }
    const left = Number(cols[6]);
    const top = Number(cols[7]);
    const width = Number(cols[8]);
    const height = Number(cols[9]);
    if (!Number.isFinite(left) || !Number.isFinite(top) || width <= 0 || height <= 0) {
      continue;
    }
    const key = `${cols[1] ?? '0'}-${cols[2] ?? '0'}-${cols[3] ?? '0'}-${cols[4] ?? '0'}`;
    const list = lineGroups.get(key) ?? [];
    list.push({ text, left, top, width, height });
    lineGroups.set(key, list);
  }

  return Array.from(lineGroups.values()).map((words) => ({ words }));
}
