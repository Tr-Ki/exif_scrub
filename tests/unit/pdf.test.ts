import { PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { cleanImageBuffer, MAX_FILE_BYTES } from '../../src/core/clean';
import { cleanPdfBuffer, detectPdfFormat, inspectPdfMetadata, scanPdfRawBytesOutsideStreams } from '../../src/core/pdf';
import { isImagePdfPolyglot } from '../../src/core/pdf-detect';
import { createSyntheticJpeg, createSyntheticPng } from '../fixtures/generate-fixtures';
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

  it('recursively strips direct/inline sub-dicts, /LastModified, and /Link annotation metadata', async () => {
    const { PDFArray, PDFDict, PDFString } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 300]);

    // Direct inline sub-dict inside page Resources containing PieceInfo, LastModified, and Metadata
    const inlineExtGState = doc.context.obj({
      GS1: doc.context.obj({
        Type: PDFName.of('ExtGState'),
        ca: 1,
        PieceInfo: doc.context.obj({ App: doc.context.obj({ Private: PDFString.of('DirectSecretPiece') }) }),
        LastModified: PDFString.of('D:20260101000000Z'),
        Metadata: doc.context.obj({ Subtype: PDFName.of('XML') }),
      }),
    });
    page.node.set(
      PDFName.of('Resources'),
      doc.context.obj({ ExtGState: inlineExtGState }),
    );
    page.node.set(PDFName.of('LastModified'), PDFString.of('D:20260202000000Z'));

    // Direct inline /Link annotation inside /Annots array
    const directLinkAnnot = doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Link'),
      Rect: [20, 20, 120, 50],
      Contents: PDFString.of('SecretLinkNote'),
      T: PDFString.of('link.author'),
      M: PDFString.of('D:20260303000000Z'),
      NM: PDFString.of('secret-annot-id-123'),
      LastModified: PDFString.of('D:20260303000000Z'),
    });
    page.node.set(PDFName.of('Annots'), doc.context.obj([directLinkAnnot]));

    const dirtyBytes = await doc.save({ useObjectStreams: false });
    const res = await cleanPdfBuffer(dirtyBytes);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const rawText = new TextDecoder('latin1').decode(res.data);
    expect(rawText).not.toContain('DirectSecretPiece');
    expect(rawText).not.toContain('SecretLinkNote');
    expect(rawText).not.toContain('link.author');
    expect(rawText).not.toContain('secret-annot-id-123');
    expect(rawText).not.toContain('D:20260101000000Z');
    expect(rawText).not.toContain('D:20260202000000Z');
    expect(rawText).not.toContain('D:20260303000000Z');
    expect(rawText).not.toContain('/LastModified');
    expect(scanPdfRawBytesOutsideStreams(res.data)).toEqual([]);

    const checkDoc = await PDFDocument.load(res.data, { updateMetadata: false });
    const checkPage = checkDoc.getPage(0);
    expect(checkPage.node.has(PDFName.of('LastModified'))).toBe(false);
    const annots = checkPage.node.lookup(PDFName.of('Annots'));
    expect(annots).toBeInstanceOf(PDFArray);
    if (annots instanceof PDFArray) {
      const linkAnnot = annots.lookup(0);
      expect(linkAnnot).toBeInstanceOf(PDFDict);
      if (linkAnnot instanceof PDFDict) {
        expect(linkAnnot.has(PDFName.of('Contents'))).toBe(false);
        expect(linkAnnot.has(PDFName.of('T'))).toBe(false);
        expect(linkAnnot.has(PDFName.of('M'))).toBe(false);
        expect(linkAnnot.has(PDFName.of('NM'))).toBe(false);
        expect(linkAnnot.has(PDFName.of('LastModified'))).toBe(false);
      }
    }
  });

  it('raw-byte verifier flags forbidden tokens outside streams without false positives inside streams', () => {
    const enc = new TextEncoder();
    const cleanWithTextStream = enc.encode(
      '%PDF-1.4\n1 0 obj\n<< /Length 42 /Information (ok) >>\nstream\n(/JavaScript /JS /Info /Metadata inside text)\nendstream\nendobj\n%%EOF\n',
    );
    expect(scanPdfRawBytesOutsideStreams(cleanWithTextStream)).toEqual([]);

    const dirtyOutsideStream = enc.encode(
      '%PDF-1.4\n1 0 obj\n<< /PieceInfo << >> /AA << >> /OpenAction << >> /JavaScript << >> /JS (x) /Metadata 2 0 R /AF [] >>\nendobj\ntrailer\n<< /Info 3 0 R >>\n%%EOF\n',
    );
    const hits = scanPdfRawBytesOutsideStreams(dirtyOutsideStream);
    expect(hits).toEqual(
      expect.arrayContaining(['/PieceInfo', '/AA', '/OpenAction', '/JavaScript', '/JS', '/Metadata', '/AF', '/Info']),
    );
  });

  it('rejects JPEG+PDF and PNG+PDF polyglot files across both detectPdfFormat and clean pipelines', async () => {
    const validJpeg = createSyntheticJpeg();
    const pdfBanner = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
    const comLen = pdfBanner.length + 2;
    const jpegPdfPolyglot = new Uint8Array(validJpeg.length + 2 + comLen);
    jpegPdfPolyglot.set(validJpeg.subarray(0, 2), 0);
    jpegPdfPolyglot[2] = 0xff;
    jpegPdfPolyglot[3] = 0xfe;
    jpegPdfPolyglot[4] = (comLen >>> 8) & 0xff;
    jpegPdfPolyglot[5] = comLen & 0xff;
    jpegPdfPolyglot.set(pdfBanner, 6);
    jpegPdfPolyglot.set(validJpeg.subarray(2), 6 + pdfBanner.length);

    expect(detectPdfFormat(jpegPdfPolyglot)).toBe(false);
    expect(isImagePdfPolyglot(jpegPdfPolyglot)).toBe(true);

    const pdfOutcome = await cleanPdfBuffer(jpegPdfPolyglot);
    expect(pdfOutcome.ok).toBe(false);
    if (!pdfOutcome.ok) {
      expect(pdfOutcome.code).toBe('UNSUPPORTED_FORMAT');
    }

    const imgOutcome = await cleanImageBuffer(jpegPdfPolyglot, { stripIccProfile: true });
    expect(imgOutcome.ok).toBe(false);
    if (!imgOutcome.ok) {
      expect(imgOutcome.code).toBe('UNSUPPORTED_FORMAT');
    }

    // PNG + %PDF- within first 1024 bytes
    const validPng = createSyntheticPng();
    const pngPolyglot = new Uint8Array(Math.max(validPng.length, 64));
    pngPolyglot.set(validPng, 0);
    pngPolyglot.set(new TextEncoder().encode('%PDF-1.5'), 33);
    expect(detectPdfFormat(pngPolyglot)).toBe(false);
    expect(isImagePdfPolyglot(pngPolyglot)).toBe(true);
    const pngOutcome = await cleanImageBuffer(pngPolyglot, { stripIccProfile: true });
    expect(pngOutcome.ok).toBe(false);
    if (!pngOutcome.ok) {
      expect(pngOutcome.code).toBe('UNSUPPORTED_FORMAT');
    }
  });
});
