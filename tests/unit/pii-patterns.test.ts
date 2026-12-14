import { describe, expect, it } from 'vitest';
import {
  detectSensitiveOcrLines,
  maskSensitivePreview,
  parseTesseractTsvToLines,
} from '../../src/core/pii-patterns';

describe('Vietnamese PII pattern detector on OCR words/lines', () => {
  it('detects VN phone numbers, emails, 12-digit CCCD, VN license plates, and context-aware bank accounts', () => {
    const ocrLines = [
      {
        words: [
          { text: 'SĐT:', left: 10, top: 10, width: 40, height: 20 },
          { text: '0912.345.678', left: 55, top: 10, width: 110, height: 20 },
        ],
      },
      {
        words: [
          { text: 'LH', left: 10, top: 40, width: 25, height: 20 },
          { text: '+84987654321', left: 40, top: 40, width: 120, height: 20 },
        ],
      },
      {
        words: [
          { text: 'Email:', left: 10, top: 70, width: 50, height: 20 },
          { text: 'user.test@example.vn', left: 65, top: 70, width: 160, height: 20 },
        ],
      },
      {
        words: [
          { text: 'CCCD', left: 10, top: 100, width: 45, height: 20 },
          { text: '079095012345', left: 60, top: 100, width: 120, height: 20 },
        ],
      },
      {
        words: [
          { text: 'Biển', left: 10, top: 130, width: 40, height: 20 },
          { text: 'số', left: 55, top: 130, width: 25, height: 20 },
          { text: '29A-123.45', left: 85, top: 130, width: 100, height: 20 },
        ],
      },
      {
        words: [
          { text: 'STK', left: 10, top: 160, width: 35, height: 20 },
          { text: 'VCB', left: 50, top: 160, width: 40, height: 20 },
          { text: '1012345678', left: 95, top: 160, width: 110, height: 20 },
        ],
      },
    ];

    const hits = detectSensitiveOcrLines(ocrLines, 400, 300);
    const categories = hits.map((h) => h.kind);
    expect(categories).toEqual(
      expect.arrayContaining(['phone', 'email', 'cccd', 'license-plate', 'bank-account']),
    );
    expect(hits.filter((h) => h.kind === 'phone')).toHaveLength(2);

    const cccdHit = hits.find((h) => h.kind === 'cccd');
    expect(cccdHit).toBeDefined();
    expect(cccdHit?.x).toBeGreaterThanOrEqual(50);
    expect(cccdHit?.y).toBeGreaterThanOrEqual(90);
    // Preview must mask middle digits so raw PII is never rendered untruncated
    expect(cccdHit?.maskedPreview).not.toContain('079095012345');
  });

  it('rejects non-province 12-digit numbers and standalone numbers without bank context', () => {
    const hits = detectSensitiveOcrLines(
      [
        {
          words: [
            { text: 'Tổng', left: 10, top: 10, width: 40, height: 20 },
            { text: 'tiền', left: 55, top: 10, width: 35, height: 20 },
            { text: '15000000', left: 95, top: 10, width: 80, height: 20 },
          ],
        },
        {
          words: [{ text: '999095012345', left: 10, top: 40, width: 120, height: 20 }], // invalid province 999
        },
      ],
      400,
      200,
    );

    expect(hits).toHaveLength(0);
    expect(maskSensitivePreview('0912345678')).toBe('091***78');
    expect(maskSensitivePreview('ab')).toBe('***');
    expect(maskSensitivePreview('123456')).toBe('12***56');
  });

  it('groups valid Tesseract TSV level-5 word boxes by line and ignores headers or empty rows', () => {
    const tsv = [
      'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
      '1\t1\t0\t0\t0\t0\t0\t0\t400\t300\t-1\t',
      '5\t1\t1\t1\t1\t1\t20\t30\t40\t18\t95\tEmail:',
      '5\t1\t1\t1\t1\t2\t68\t30\t150\t18\t95\tabc@example.vn',
      '5\t1\t1\t1\t2\t1\t20\t60\t0\t18\t90\tbadwidth',
      '5\t1\t1\t1\t2\t2\t20\t60\t40\t18\t90\t   ',
      'badrow',
    ].join('\n');

    const lines = parseTesseractTsvToLines(tsv);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.words).toHaveLength(2);
    const matches = detectSensitiveOcrLines(lines, 400, 300);
    expect(matches).toHaveLength(1);
    expect(matches[0]?.kind).toBe('email');
    expect(matches[0]?.maskedPreview).toBe('ab***@example.vn');
  });
});
