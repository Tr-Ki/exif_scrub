import { createRandomFilename } from './filename';
import { detectPdfFormat } from './pdf-detect';
import type { ExposureItem, InspectResult, CleanOutcome } from './types';

export { detectPdfFormat };

const MAX_PDF_BYTES = 100 * 1024 * 1024;

export interface PdfInspectReport extends InspectResult {
  readonly pageCount: number;
}

function hasPdfIncrementalUpdate(bytes: Uint8Array): boolean {
  // Multiple %%EOF markers indicate incremental update revisions that may retain prior metadata/content
  const text = new TextDecoder('latin1').decode(bytes);
  const matches = text.match(/%%EOF/g);
  return (matches?.length ?? 0) > 1;
}

export async function inspectPdfMetadata(bytes: Uint8Array): Promise<PdfInspectReport> {
  const { PDFDocument, PDFDict, PDFName } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });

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
    const { PDFArray, PDFDict, PDFDocument, PDFName } = await import('pdf-lib');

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

    const beforeInspect = await inspectPdfMetadata(bytes);

    // Build a clean brand-new PDFDocument to discard all old incremental revisions & unreferenced objects
    const cleanDoc = await PDFDocument.create({ updateMetadata: false });
    const indices = srcDoc.getPageIndices();
    const copiedPages = await cleanDoc.copyPages(srcDoc, indices);

    for (const page of copiedPages) {
      page.node.delete(PDFName.of('Thumb'));
      page.node.delete(PDFName.of('Metadata'));
      page.node.delete(PDFName.of('AA'));
      page.node.delete(PDFName.of('PieceInfo'));

      // Strip FileAttachment or JavaScript annotations if present
      const annots = page.node.lookup(PDFName.of('Annots'));
      if (annots instanceof PDFArray) {
        for (let i = annots.size() - 1; i >= 0; i--) {
          const annot = annots.lookup(i);
          if (annot instanceof PDFDict) {
            const subtype = annot.get(PDFName.of('Subtype'));
            if (subtype === PDFName.of('FileAttachment')) {
              annots.remove(i);
              continue;
            }
            const action = annot.lookup(PDFName.of('A'));
            if (action instanceof PDFDict) {
              const s = action.get(PDFName.of('S'));
              if (s === PDFName.of('JavaScript') || s === PDFName.of('Launch')) {
                annots.remove(i);
              }
            }
          }
        }
      }
      cleanDoc.addPage(page);
    }

    // Remove Catalog-level metadata, scripts, embedded files, and piece info
    cleanDoc.catalog.delete(PDFName.of('Metadata'));
    cleanDoc.catalog.delete(PDFName.of('OpenAction'));
    cleanDoc.catalog.delete(PDFName.of('AA'));
    cleanDoc.catalog.delete(PDFName.of('Names'));
    cleanDoc.catalog.delete(PDFName.of('PieceInfo'));
    cleanDoc.catalog.delete(PDFName.of('Perms'));

    // Strip Info dictionary & Trailer ID completely so pdf-lib defaults (Producer/CreationDate) are not written
    cleanDoc.context.trailerInfo.Info = undefined;
    cleanDoc.context.trailerInfo.ID = undefined;

    const cleanBytes = await cleanDoc.save({
      useObjectStreams: false,
      updateFieldAppearances: false,
    });

    // Self-verify rewritten PDF bytes
    const checkDoc = await PDFDocument.load(cleanBytes, { updateMetadata: false });
    const remaining: string[] = [];
    if (checkDoc.context.trailerInfo.Info !== undefined) {
      remaining.push('Trailer.Info');
    }
    if (checkDoc.context.trailerInfo.ID !== undefined) {
      remaining.push('Trailer.ID');
    }
    if (checkDoc.catalog.has(PDFName.of('Metadata'))) {
      remaining.push('Catalog.Metadata');
    }
    if (checkDoc.catalog.has(PDFName.of('OpenAction'))) {
      remaining.push('Catalog.OpenAction');
    }
    if (checkDoc.catalog.has(PDFName.of('Names'))) {
      remaining.push('Catalog.Names');
    }
    for (const p of checkDoc.getPages()) {
      if (p.node.has(PDFName.of('Thumb'))) {
        remaining.push('Page.Thumb');
        break;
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
