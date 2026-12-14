import type * as PdfLibModuleType from 'pdf-lib';
import type { PDFDict as PdfDictType } from 'pdf-lib';
import { createRandomFilename } from './filename';
import { detectPdfFormat } from './pdf-detect';
import type { ExposureItem, InspectResult, CleanOutcome } from './types';

export { detectPdfFormat };

const MAX_PDF_BYTES = 100 * 1024 * 1024;

export interface PdfInspectReport extends InspectResult {
  readonly pageCount: number;
}

function hasPdfIncrementalUpdate(bytes: Uint8Array): boolean {
  // Scan raw bytes directly for %%EOF markers without decoding up to 100 MB into a JS string
  let count = 0;
  for (let i = 0; i <= bytes.length - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x25 && // %
      bytes[i + 2] === 0x45 && // E
      bytes[i + 3] === 0x4f && // O
      bytes[i + 4] === 0x46 // F
    ) {
      count += 1;
      if (count > 1) {
        return true;
      }
      i += 4;
    }
  }
  return false;
}

type PdfLibModule = typeof PdfLibModuleType;

function inspectLoadedPdf(
  doc: Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>,
  bytes: Uint8Array,
  pdfLib: PdfLibModule,
): PdfInspectReport {
  const { PDFDict, PDFName } = pdfLib;
  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt !== undefined) {
    throw new Error('ENCRYPTED_PDF');
  }

  const items: ExposureItem[] = [];
  const rawMarkers: string[] = [];
  let deviceFieldCount = 0;

  const author = doc.getAuthor()?.trim();
  if (author) {
    rawMarkers.push('Info.Author');
    items.push({
      id: 'pdf-author',
      category: 'author',
      risk: 'high',
      labelVi: 'Tác giả PDF (Info.Author)',
      valueText: author,
      explanationVi: 'Tên người dùng hoặc tài khoản hệ thống tạo tệp PDF.',
    });
  }

  const title = doc.getTitle()?.trim();
  const subject = doc.getSubject()?.trim();
  const keywords = doc.getKeywords()?.trim();
  if (title || subject || keywords) {
    rawMarkers.push('Info.Title/Subject/Keywords');
    items.push({
      id: 'pdf-title',
      category: 'comment',
      risk: 'medium',
      labelVi: 'Tiêu đề / Chủ đề / Từ khóa PDF',
      valueText: [title, subject, keywords].filter(Boolean).join(' · '),
      explanationVi: 'Thông tin mô tả tài liệu được lưu trong từ điển Info.',
    });
  }

  const creator = doc.getCreator()?.trim();
  const producer = doc.getProducer()?.trim();
  if (creator || producer) {
    deviceFieldCount += 1;
    rawMarkers.push('Info.Creator/Producer');
    items.push({
      id: 'pdf-software',
      category: 'software',
      risk: 'medium',
      labelVi: 'Phần mềm tạo / xuất PDF',
      valueText: [creator, producer].filter(Boolean).join(' / '),
      explanationVi: 'Tiết lộ ứng dụng văn phòng, hệ điều hành hoặc công cụ đã tạo PDF.',
    });
  }

  const cDate = doc.getCreationDate();
  const mDate = doc.getModificationDate();
  if (cDate || mDate) {
    rawMarkers.push('Info.Dates');
    items.push({
      id: 'pdf-dates',
      category: 'timestamp',
      risk: 'medium',
      labelVi: 'Ngày tạo & ngày sửa đổi PDF',
      valueText: [cDate?.toISOString(), mDate?.toISOString()].filter(Boolean).join(' → '),
      explanationVi: 'Thời điểm chính xác tài liệu được khởi tạo và chỉnh sửa.',
    });
  }

  if (doc.catalog.has(PDFName.of('Metadata'))) {
    rawMarkers.push('Catalog.Metadata (XMP)');
    items.push({
      id: 'pdf-xmp',
      category: 'xmp-iptc',
      risk: 'high',
      labelVi: 'Luồng XMP Metadata',
      valueText: 'Phát hiện gói XMP XML gắn ở Catalog',
      explanationVi: 'XMP có thể chứa lịch sử chỉnh sửa, tên tác giả, phần mềm và ID tài liệu.',
    });
  }

  const names = doc.catalog.lookup(PDFName.of('Names'));
  const hasJs =
    doc.catalog.has(PDFName.of('OpenAction')) ||
    doc.catalog.has(PDFName.of('AA')) ||
    (names instanceof PDFDict && names.has(PDFName.of('JavaScript')));
  if (hasJs) {
    rawMarkers.push('JavaScript/OpenAction');
    items.push({
      id: 'pdf-js',
      category: 'pdf-security',
      risk: 'high',
      labelVi: 'Mã JavaScript / Hành động tự chạy',
      valueText: 'Phát hiện OpenAction / JavaScript / AA',
      explanationVi: 'PDF chứa script hoặc hành động tự động khi mở file.',
    });
  }

  if (names instanceof PDFDict && names.has(PDFName.of('EmbeddedFiles'))) {
    rawMarkers.push('EmbeddedFiles');
    items.push({
      id: 'pdf-embedded',
      category: 'pdf-structure',
      risk: 'high',
      labelVi: 'Tệp đính kèm ẩn (EmbeddedFiles)',
      valueText: 'Phát hiện danh sách tệp nhúng trong PDF',
      explanationVi: 'Tệp đính kèm có thể mang dữ liệu phụ hoặc tệp gốc chưa xóa metadata.',
    });
  }

  let hasThumb = false;
  for (const page of doc.getPages()) {
    if (page.node.has(PDFName.of('Thumb'))) {
      hasThumb = true;
      break;
    }
  }
  if (hasThumb) {
    rawMarkers.push('Page.Thumb');
    items.push({
      id: 'pdf-thumb',
      category: 'thumbnail',
      risk: 'medium',
      labelVi: 'Ảnh thu nhỏ trang (Page Thumb)',
      valueText: 'Có nhúng thumbnail trang',
      explanationVi: 'Thumbnail trang lưu bản xem trước cũ của trang tài liệu.',
    });
  }

  if (hasPdfIncrementalUpdate(bytes)) {
    rawMarkers.push('IncrementalUpdates');
    items.push({
      id: 'pdf-incremental',
      category: 'pdf-structure',
      risk: 'medium',
      labelVi: 'Lịch sử cập nhật tăng dần (Incremental Updates)',
      valueText: 'Phát hiện nhiều khối %%EOF',
      explanationVi: 'Các lần lưu trước vẫn còn nằm ở phần cũ của tệp PDF. ExifScrub sẽ viết lại toàn bộ tệp sạch.',
    });
  }

  if (doc.context.trailerInfo.ID !== undefined) {
    rawMarkers.push('Trailer.ID');
  }

  return {
    format: 'pdf',
    items,
    orientation: 1,
    hasEmbeddedThumbnail: hasThumb,
    hasIccProfile: false,
    gpsFieldCount: 0,
    deviceFieldCount,
    totalFieldCount: items.length,
    rawMarkersFound: rawMarkers,
    pageCount: doc.getPageCount(),
  };
}

export async function inspectPdfMetadata(bytes: Uint8Array): Promise<PdfInspectReport> {
  const pdfLib = await import('pdf-lib');
  const doc = await pdfLib.PDFDocument.load(bytes, { updateMetadata: false });
  return inspectLoadedPdf(doc, bytes, pdfLib);
}

const REMOVED_GRAPH_KEYS = [
  'Metadata',
  'PieceInfo',
  'AF',
  'AA',
  'OpenAction',
  'Names',
  'JavaScript',
  'EmbeddedFiles',
  'EF',
  'Thumb',
  'RichMediaSettings',
  'RichMediaContent',
] as const;

const DANGEROUS_ACTION_TYPES = new Set([
  'JavaScript',
  'Launch',
  'SubmitForm',
  'ImportData',
  'URI',
  'GoToE',
  'GoToR',
]);

const UNSAFE_ANNOT_SUBTYPES = new Set([
  'FileAttachment',
  'RichMedia',
  '3D',
  'Sound',
  'Movie',
  'Screen',
]);

const PRIVACY_ANNOT_SUBTYPES = new Set([
  'Text',
  'FreeText',
  'Popup',
  'Highlight',
  'Underline',
  'StrikeOut',
  'Squiggly',
  'Line',
  'Square',
  'Circle',
  'Polygon',
  'PolyLine',
  'Stamp',
  'Caret',
  'Ink',
  'Widget',
]);

/**
 * Rewrites a PDF into a brand-new PDFDocument (eliminating incremental update history,
 * Info dictionary, XMP Metadata, JavaScript/OpenAction/EmbeddedFiles, page Thumbnails,
 * and Trailer IDs), then reloads the output to verify zero sensitive structures remain.
 */
export async function cleanPdfBuffer(bytes: Uint8Array): Promise<CleanOutcome> {
  if (bytes.length === 0) {
    return { ok: false, code: 'CORRUPT_HEADER', detail: 'Tệp PDF rỗng (0 bytes)' };
  }
  if (bytes.length > MAX_PDF_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      detail: `Kích thước tệp PDF (${Math.round(bytes.length / (1024 * 1024))} MB) vượt giới hạn 100 MB`,
    };
  }
  if (!detectPdfFormat(bytes)) {
    return { ok: false, code: 'UNSUPPORTED_FORMAT', detail: 'Không tìm thấy chữ ký %PDF- hợp lệ' };
  }

  try {
    const pdfLib = await import('pdf-lib');
    const { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream } = pdfLib;

    let srcDoc: Awaited<ReturnType<typeof PDFDocument.load>>;
    try {
      srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/encrypt/i.test(msg)) {
        return {
          ok: false,
          code: 'ENCRYPTED_PDF',
          detail: 'Tệp PDF có mã hóa/mật khẩu nên không thể xử lý an toàn ở trình duyệt',
        };
      }
      return {
        ok: false,
        code: 'CORRUPT_HEADER',
        detail: 'Tệp PDF bị hỏng hoặc dùng cấu trúc không hỗ trợ',
      };
    }

    if (srcDoc.isEncrypted || srcDoc.context.trailerInfo.Encrypt !== undefined) {
      return {
        ok: false,
        code: 'ENCRYPTED_PDF',
        detail: 'Tệp PDF có mã hóa/mật khẩu nên không thể xử lý an toàn ở trình duyệt',
      };
    }

    const beforeInspect = inspectLoadedPdf(srcDoc, bytes, pdfLib);

    // Build a clean brand-new PDFDocument to discard all old incremental revisions & unreferenced objects
    const cleanDoc = await PDFDocument.create({ updateMetadata: false });
    const indices = srcDoc.getPageIndices();
    const copiedPages = await cleanDoc.copyPages(srcDoc, indices);

    const isUnsafeAction = (dict: PdfDictType): boolean => {
      const s = dict.get(PDFName.of('S'));
      return s instanceof PDFName && DANGEROUS_ACTION_TYPES.has(s.decodeText());
    };

    const sanitizeDict = (dict: PdfDictType) => {
      for (const key of REMOVED_GRAPH_KEYS) {
        dict.delete(PDFName.of(key));
      }
      dict.delete(PDFName.of('Next'));

      const typeVal = dict.get(PDFName.of('Type'));
      if (typeVal === PDFName.of('Thread')) {
        dict.delete(PDFName.of('I'));
      }

      if (isUnsafeAction(dict)) {
        dict.delete(PDFName.of('S'));
        dict.delete(PDFName.of('JS'));
        dict.delete(PDFName.of('F'));
        dict.delete(PDFName.of('Win'));
        dict.delete(PDFName.of('Unix'));
        dict.delete(PDFName.of('Mac'));
        dict.delete(PDFName.of('URI'));
      }

      const inlineAction = dict.lookup(PDFName.of('A'));
      if (inlineAction instanceof PDFDict) {
        inlineAction.delete(PDFName.of('Next'));
        if (isUnsafeAction(inlineAction)) {
          dict.delete(PDFName.of('A'));
        }
      }

      const subtype = dict.get(PDFName.of('Subtype'));
      const isAnnot = typeVal === PDFName.of('Annot') || subtype !== undefined;
      if (isAnnot && subtype instanceof PDFName && PRIVACY_ANNOT_SUBTYPES.has(subtype.decodeText())) {
        dict.delete(PDFName.of('T'));
        dict.delete(PDFName.of('TU'));
        dict.delete(PDFName.of('Contents'));
        dict.delete(PDFName.of('RC'));
        dict.delete(PDFName.of('M'));
        dict.delete(PDFName.of('CreationDate'));
        dict.delete(PDFName.of('Subj'));
        dict.delete(PDFName.of('V'));
        dict.delete(PDFName.of('A'));
      }
    };

    for (const page of copiedPages) {
      page.node.delete(PDFName.of('B'));
      const annots = page.node.lookup(PDFName.of('Annots'));
      if (annots instanceof PDFArray) {
        for (let i = annots.size() - 1; i >= 0; i--) {
          const annot = annots.lookup(i);
          if (!(annot instanceof PDFDict)) {
            continue;
          }
          const subtype = annot.get(PDFName.of('Subtype'));
          if (subtype instanceof PDFName && UNSAFE_ANNOT_SUBTYPES.has(subtype.decodeText())) {
            annots.remove(i);
            continue;
          }
          sanitizeDict(annot);
        }
      }
      cleanDoc.addPage(page);
    }

    // Remove Catalog-level metadata, scripts, embedded files, forms, and piece info
    cleanDoc.catalog.delete(PDFName.of('AcroForm'));
    cleanDoc.catalog.delete(PDFName.of('Perms'));

    // Graph-wide sweep across EVERY indirect object copied into cleanDoc (XObjects, Fonts, ColorSpaces, Annots)
    for (const [, obj] of cleanDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFStream) {
        sanitizeDict(obj.dict);
      } else if (obj instanceof PDFDict) {
        sanitizeDict(obj);
      }
    }

    // Strip Info dictionary & Trailer ID completely so pdf-lib defaults (Producer/CreationDate) are not written
    cleanDoc.context.trailerInfo.Info = undefined;
    cleanDoc.context.trailerInfo.ID = undefined;

    const cleanBytes = await cleanDoc.save({
      useObjectStreams: false,
      updateFieldAppearances: false,
    });

    // Independent fail-closed graph verification across EVERY indirect dict/stream in rewritten PDF
    const checkDoc = await PDFDocument.load(cleanBytes, { updateMetadata: false });
    const remaining: string[] = [];
    if (checkDoc.context.trailerInfo.Info !== undefined) {
      remaining.push('Trailer.Info');
    }
    if (checkDoc.context.trailerInfo.ID !== undefined) {
      remaining.push('Trailer.ID');
    }
    for (const [, obj] of checkDoc.context.enumerateIndirectObjects()) {
      const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : null;
      if (!dict) {
        continue;
      }
      for (const forbidden of ['Metadata', 'PieceInfo', 'AF', 'AA', 'OpenAction', 'Names', 'Thumb', 'JavaScript', 'EmbeddedFiles']) {
        if (dict.has(PDFName.of(forbidden))) {
          remaining.push(forbidden);
        }
      }
    }

    if (remaining.length > 0) {
      return {
        ok: false,
        code: 'VERIFICATION_FAILED',
        detail: `Xác minh PDF thất bại: còn ${remaining.join(', ')}`,
      };
    }

    return {
      ok: true,
      inputFormat: 'pdf',
      outputFormat: 'pdf',
      outputMime: 'application/pdf',
      data: cleanBytes,
      randomName: createRandomFilename('pdf'),
      beforeInspect,
      stripReport: {
        removedMarkers: beforeInspect.rawMarkersFound,
        keptIccProfile: false,
        reencoded: true,
        reencodeReason: 'none',
      },
      verification: {
        verified: true,
        gpsFieldCount: 0,
        deviceFieldCount: 0,
        hasThumbnail: false,
        remainingMarkers: [],
        summaryVi: `Đã xác minh PDF (${cleanDoc.getPageCount()} trang): 0 Info, 0 XMP, 0 JavaScript/đính kèm`,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi xử lý PDF';
    if (msg === 'ENCRYPTED_PDF' || /encrypt/i.test(msg)) {
      return {
        ok: false,
        code: 'ENCRYPTED_PDF',
        detail: 'Tệp PDF có mã hóa/mật khẩu nên không thể xử lý an toàn ở trình duyệt',
      };
    }
    return { ok: false, code: 'CORRUPT_HEADER', detail: msg };
  }
}
