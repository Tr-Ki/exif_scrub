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
    expect(reloaded.catalog.has(PDFName.of('AcroForm'))).toBe(false);
  });

  it('strips XMP Metadata/PieceInfo/AF on page sub-objects and annotation authors/AA/chained Next JS', async () => {
    const { PDFDict, PDFStream, PDFString } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);

    // Embedded XObject with XMP Metadata + PieceInfo + AF
    const xmpStream = doc.context.flateStream('<x:xmpmeta>SecretCamModel</x:xmpmeta>');
    const embeddedFileStream = doc.context.flateStream('SECRET_ATTACHMENT_BYTES');
    const afSpec = doc.context.obj({
      Type: PDFName.of('Filespec'),
      F: PDFString.of('secret.txt'),
      EF: doc.context.obj({ F: doc.context.register(embeddedFileStream) }),
    });
    const imgStream = doc.context.flateStream(new Uint8Array([0, 0, 0]), {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Image'),
      Width: 1,
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: PDFName.of('DeviceGray'),
      Metadata: doc.context.register(xmpStream),
      PieceInfo: doc.context.obj({ Photoshop: doc.context.obj({ Private: PDFString.of('SecretLayer') }) }),
      AF: [doc.context.register(afSpec)],
    });
    page.node.set(
      PDFName.of('Resources'),
      doc.context.obj({ XObject: doc.context.obj({ Im1: doc.context.register(imgStream) }) }),
    );

    // Comment annotation with author /T, /AA JavaScript, and chained /Next JS
    const commentAnnot = doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Text'),
      Rect: [10, 10, 40, 40],
      T: PDFString.of('secret.reviewer'),
      Contents: PDFString.of('Hidden comment'),
      AA: doc.context.obj({ E: doc.context.obj({ S: PDFName.of('JavaScript'), JS: PDFString.of('badAA()') }) }),
      A: doc.context.obj({
        S: PDFName.of('GoTo'),
        Next: doc.context.obj({ S: PDFName.of('JavaScript'), JS: PDFString.of('badNext()') }),
      }),
    });
    page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(commentAnnot)]));

    const dirtyBytes = await doc.save({ useObjectStreams: false });
    const res = await cleanPdfBuffer(dirtyBytes);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const rawText = new TextDecoder('latin1').decode(res.data);
    expect(rawText).not.toContain('SecretCamModel');
    expect(rawText).not.toContain('SecretLayer');
    expect(rawText).not.toContain('SECRET_ATTACHMENT_BYTES');
    expect(rawText).not.toContain('secret.reviewer');
    expect(rawText).not.toContain('Hidden comment');
    expect(rawText).not.toContain('badAA');
    expect(rawText).not.toContain('badNext');

    const checkDoc = await PDFDocument.load(res.data, { updateMetadata: false });
    for (const [, obj] of checkDoc.context.enumerateIndirectObjects()) {
      const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : null;
      if (!dict) continue;
      expect(dict.has(PDFName.of('Metadata'))).toBe(false);
      expect(dict.has(PDFName.of('PieceInfo'))).toBe(false);
      expect(dict.has(PDFName.of('AF'))).toBe(false);
      expect(dict.has(PDFName.of('AA'))).toBe(false);
    }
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
