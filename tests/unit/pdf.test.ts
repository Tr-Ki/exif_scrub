import { PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES } from '../../src/core/clean';
import { cleanPdfBuffer, detectPdfFormat, inspectPdfMetadata } from '../../src/core/pdf';
import { createEncryptedMarkerPdf, createSyntheticDirtyPdf } from '../fixtures/generate-pdf-fixtures';

describe('PDF metadata scrubber', () => {
  it('detects PDF magic bytes and inspects Info, XMP, JS, embedded files, and thumbnails', async () => {
    const dirty = await createSyntheticDirtyPdf();
    expect(detectPdfFormat(dirty)).toBe(true);
    expect(detectPdfFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe(false);

    const report = await inspectPdfMetadata(dirty);
    expect(report.pageCount).toBe(1);
    expect(report.items.map((i) => i.id)).toEqual(
      expect.arrayContaining(['pdf-author', 'pdf-title', 'pdf-software', 'pdf-dates', 'pdf-xmp', 'pdf-js', 'pdf-thumb']),
    );
  });

  it('rewrites PDF cleanly removing Info, XMP, JS, EmbeddedFiles, Thumb, Trailer ID, and old incremental history', async () => {
    const dirty = await createSyntheticDirtyPdf();
    const res = await cleanPdfBuffer(dirty);

    expect(res.ok).toBe(true);
    if (!res.ok) {
      return;
    }

    expect(res.randomName).toMatch(/^exif-scrub-[0-9a-f]{24}\.pdf$/);
    expect(res.verification.verified).toBe(true);

    const rawText = new TextDecoder('latin1').decode(res.data);
    expect(rawText).not.toContain('Nguyen Van A');
    expect(rawText).not.toContain('Secret Financial Report');
    expect(rawText).not.toContain('XmpSecretAuthor');
    expect(rawText).not.toContain('SyntheticJS');
    expect(rawText).not.toContain('OldHiddenRevision');
    expect(rawText).not.toContain('0123456789ABCDEF');
    expect(rawText).not.toContain('/Info');
    expect(rawText).not.toContain('/ID');

    const reloaded = await PDFDocument.load(res.data, { updateMetadata: false });
    // Inspect trailer keys before calling getTitle()/getAuthor(), which lazily allocate an in-memory Info dict
    expect(reloaded.context.trailerInfo.Info).toBeUndefined();
    expect(reloaded.context.trailerInfo.ID).toBeUndefined();
    expect(reloaded.getPageCount()).toBe(1);
    expect(reloaded.getTitle()).toBeUndefined();
    expect(reloaded.getAuthor()).toBeUndefined();
    expect(reloaded.getCreator()).toBeUndefined();
    expect(reloaded.getProducer()).toBeUndefined();
    expect(reloaded.getSubject()).toBeUndefined();
    expect(reloaded.catalog.has(PDFName.of('Metadata'))).toBe(false);
    expect(reloaded.catalog.has(PDFName.of('OpenAction'))).toBe(false);
    expect(reloaded.catalog.has(PDFName.of('Names'))).toBe(false);
  });

  it('rejects encrypted, corrupt, and oversized PDFs with clear error codes', async () => {
    const encrypted = await createEncryptedMarkerPdf();
    const rEnc = await cleanPdfBuffer(encrypted);
    expect(rEnc.ok).toBe(false);
    if (!rEnc.ok) {
      expect(rEnc.code).toBe('ENCRYPTED_PDF');
    }

    const corrupt = new TextEncoder().encode('%PDF-1.7\nGARBAGE_CORRUPT_BODY');
    const rCorrupt = await cleanPdfBuffer(corrupt);
    expect(rCorrupt.ok).toBe(false);
    if (!rCorrupt.ok) {
      expect(rCorrupt.code).toBe('CORRUPT_HEADER');
    }

    const oversized = new Uint8Array(MAX_FILE_BYTES + 1);
    oversized.set([0x25, 0x50, 0x44, 0x46, 0x2d], 0);
    const rBig = await cleanPdfBuffer(oversized);
    expect(rBig.ok).toBe(false);
    if (!rBig.ok) {
      expect(rBig.code).toBe('FILE_TOO_LARGE');
    }
  });
});
