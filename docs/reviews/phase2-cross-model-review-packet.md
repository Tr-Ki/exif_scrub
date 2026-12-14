# Gói Rà Soát Chéo (Cross-Model Security Review Packet) — ExifScrub Giai đoạn 2

Tài liệu này tổng hợp phạm vi thay đổi, mô hình mối đe dọa và prompt chuẩn bị sẵn để bạn chạy **Gemini CLI** hoặc **Codex CLI** phản biện độc lập trên 4 file cốt lõi (chưa chỉnh sửa thêm bất kỳ dòng nào trên 4 file này kể từ commit `f1296d3`):

- `src/core/pdf.ts`
- `src/core/pdf-detect.ts`
- `src/core/redact.ts`
- `src/workers/ocr.worker.ts`

---

## 1. Lệnh lấy diff đầy đủ để đưa vào model khác

```bash
# Lấy diff toàn bộ 4 file trọng yếu so với cuối Phase 1 (ded0d1c)
git diff ded0d1c..f1296d3 -- src/core/pdf.ts src/core/pdf-detect.ts src/core/redact.ts src/workers/ocr.worker.ts
```

Nếu muốn xem cả trạng thái đầy đủ của 4 file hiện tại ở `HEAD`:

```bash
cat src/core/pdf-detect.ts src/core/pdf.ts src/core/redact.ts src/workers/ocr.worker.ts
```

---

## 2. Mô hình mối đe dọa & Bất biến bảo mật (Invariants) cần kiểm chứng

1. **PDF Metadata Scrubber (`src/core/pdf.ts`, `src/core/pdf-detect.ts`):**
   - Viết lại tài liệu sạch qua `pdf-lib` (`PDFDocument.create()` + `copyPages()`), xóa `Info`, `ID`, tất cả `Metadata` (XMP), `PieceInfo`, `AF` (Associated Files / embedded streams), `AA`, `OpenAction`, `Names`, `EmbeddedFiles`, `Thumb`, `JavaScript`, `AcroForm`, `/B` -> `/Thread` `/I`, chained `/Next` action, và annotation metadata (`/T`, `/Contents`, `/M`, `/CreationDate`, `/V`).
   - Đọc kiểm tra lại **toàn bộ** `enumerateIndirectObjects()` sau `save()` (fail-closed: nếu còn bất kỳ khóa cấm nào thì trả `VERIFICATION_FAILED`).
   - Từ chối rõ ràng PDF mã hóa (`ENCRYPTED_PDF`), file hỏng/rỗng (`CORRUPT_HEADER`), hoặc vượt 100 MB (`FILE_TOO_LARGE`).
   - **Câu hỏi phản biện cần soi:** Liệu có vector metadata ẩn nào khác trong PDF không bị quét (như `/StructTreeRoot`, `/MarkInfo`, `/Metadata` bên trong Form XObject lồng sâu, `/URI` trong Link annotation, chữ ký số `/Sig`/`/DocMDP`, hoặc decompression bomb `/ObjStm` lớn gấp nhiều lần kích thước tệp)?

2. **Pixel-First Redaction (`src/core/redact.ts`):**
   - Không có bất kỳ Gaussian blur nào; chỉ dùng Phủ đen đặc (`#000000`, alpha 255) và Pixelate khối lớn (tối thiểu 16px, chia đều cột/hàng để mép phải/dưới không bao giờ còn ô `1x1` nguyên vẹn).
   - Ảnh đầu ra phải được dựng từ pixel đã che -> chạy qua bộ lọc allowlist (`stripJpegMetadata` / `stripPngMetadata` / `stripWebpMetadata`) để xóa mọi EXIF/thumbnail -> chạy `verifyCleanImage` fail-closed.
   - **Câu hỏi phản biện cần soi:** Nếu vùng che được áp dụng trên JPEG/PNG/WebP có `Orientation != 1` (khi gọi trực tiếp API ngoài UI hoặc qua fallback), hoặc nếu `redactImageToBuffer` gặp ảnh có kênh alpha bán trong suốt, hoặc vùng có cạnh `< 16px` sát biên ảnh, có rủi ro rò rỉ pixel gốc hay sai lệch tọa độ nào không?

3. **Offline OCR Worker (`src/workers/ocr.worker.ts`):**
   - Dùng `tesseract-core-lstm.js` + `virtual:ocr-wasm` (`wasmBinary` nạp từ chunk JS cục bộ, không gọi `fetch("data:...")`) + `virtual:tessdata-vie` / `virtual:tessdata-eng` (`4.0.0_best_int`) giải nén bằng `fflate.gunzipSync` vào Emscripten MEMFS `/tessdata`.
   - Phải chạy hoàn toàn dưới HTTP/meta CSP `connect-src 'none'`; không gọi `console.*`; không dùng `localStorage`/`IndexedDB`; zero-fill (`fill(0)`) buffer `rgba`, `wasmBinary`, và WASM heap `HEAPU8[imgPtr..]` trước `_free(imgPtr)`; hủy `tsv` & `lines` trước khi trả về `SensitiveSuggestion[]` đã mask.
   - **Câu hỏi phản biện cần soi:** Có tình huống lỗi nào khiến `HEAPU8`, `MEMFS`, hoặc Emscripten C++ object không được giải phóng? `tesseract-core-lstm.js` còn bất kỳ code path nào gọi `fetch` / `XMLHttpRequest` / `importScripts` ra ngoài không?

---

## 3. Prompt gợi ý để dán cho Gemini CLI / Codex CLI

```text
Bạn là chuyên gia bảo mật ứng dụng web & phân tích định dạng nhị phân độc lập.
Hãy rà soát khắt khe 4 file sau của ExifScrub (KHÔNG sửa code, chỉ phân tích lỗi thực tế):
- src/core/pdf.ts
- src/core/pdf-detect.ts
- src/core/redact.ts
- src/workers/ocr.worker.ts

Hãy đọc mã nguồn (hoặc git diff ded0d1c..f1296d3) và tìm mọi lỗ hổng rò rỉ dữ liệu, bypass xóa metadata, DoS/OOM, giữ PII trong RAM/WASM heap, hoặc nguy cơ vi phạm CSP connect-src 'none'. Xếp hạng theo CRITICAL / HIGH / MEDIUM / LOW kèm file:line và kịch bản tái hiện cụ thể. Nếu một kiểm soát đã an toàn, hãy nêu ngắn gọn bằng chứng từ dòng code bạn đã đọc.
```
