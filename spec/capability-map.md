# Capability Map: CleanShot — V1

Tài liệu này phân rã CleanShot thành 7 module độc lập, đơn nhiệm (single-responsibility), không có phụ thuộc vòng (cycle-free), sắp xếp theo thứ tự triển khai từng giai đoạn.

> **Quy tắc biên module:**
> - Các module id dùng `kebab-case` cố định, không đổi tên giữa chừng.
> - Mũi tên phụ thuộc chỉ đi một chiều (`A → B` nghĩa là `B` phụ thuộc vào `A`).
> - Các module lõi (`core-*`) trả về dữ liệu có cấu trúc và mã lỗi rõ ràng, không chứa logic DOM hay text giao diện cố định; tầng `app-ui` ánh xạ sang thông báo tiếng Việt tự nhiên.

---

## Bảng Module & Phụ Thuộc

| Module ID | Giai đoạn | Trách nhiệm chính | Phụ thuộc vào | Hợp đồng giao diện (Boundary Contract) |
|---|---|---|---|---|
| `core-metadata` | Giai đoạn 1 | Đọc & phân tích metadata (`exifr`); phân loại mức độ rủi ro (Cao / Trung bình / Thấp + giải thích); xóa metadata lossless cho JPEG (`APP1` EXIF/XMP, `APP13` IPTC, `COM`, `APP2` MPF, tùy chọn giữ/xóa `APP2` ICC, giữ nguyên `APP0`/`APP14`), PNG (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`), WebP (`EXIF`, `XMP ` + cập nhật bit cờ `VP8X` & kích thước RIFF); xử lý JPEG Orientation ≠ 1 (bake xoay vào pixel ở quality 0.95 rồi mới xóa EXIF); giải mã HEIC/HEIF bằng `libheif-js` WASM sang JPEG rồi làm sạch; fallback canvas kèm cờ cảnh báo giảm chất lượng; tái xác minh file đầu ra (`verifyCleanResult`); sinh tên file ngẫu nhiên bằng `crypto.getRandomValues`. | `—` | Nhận `Uint8Array` + `mimeType` + `CleanOptions`; trả về `InspectResult`, `CleanResult` (bytes sạch, danh sách segment/chunk đã xóa, cờ `reencoded`/`reencodeReason`, kết quả xác minh sau xóa, tên file ngẫu nhiên). Không chạm DOM, không giữ `ObjectURL`. |
| `batch-worker` | Giai đoạn 1 | Điều phối xử lý hàng loạt qua Web Worker để ảnh 20MB+ không làm đơ UI; quản lý hàng đợi & giới hạn đồng thời (concurrency = 2); theo dõi trạng thái từng file (`pending`, `processing`, `done`, `error`); quản lý vòng đời `URL.createObjectURL` và thu hồi (`revokeObjectURL`) nghiêm ngặt; đóng gói ZIP cục bộ bằng `fflate` (chế độ Store không nén lại ảnh). | `core-metadata` | Nhận `File[]` + `CleanOptions`; phát sự kiện cập nhật tiến độ & kết quả từng file; cung cấp API `buildZip(cleanedItems)` và `cleanupAllResources()` để thu hồi toàn bộ ObjectURL và đóng Worker/ImageBitmap khi hủy hoặc kết thúc phiên. |
| `app-ui` | Giai đoạn 1 | Giao diện Preact + TypeScript: vùng kéo thả/chọn nhiều ảnh, bảng "Ảnh của bạn đang để lộ gì" (tọa độ GPS dạng văn bản thuần, **tuyệt đối không nhúng bản đồ bên thứ ba**), so sánh Trước/Sau (ảnh + metadata + kết quả xác minh "Đã xác minh: 0 trường GPS, 0 trường thiết bị"), tải từng ảnh hoặc tải ZIP, dark mode, responsive mobile, WCAG 2.2 AA (bàn phím, aria-label, tương phản), xử lý lỗi rõ ràng (file hỏng, định dạng không hỗ trợ, ảnh quá lớn). | `batch-worker` | Không tự parse binary ảnh trực tiếp; mọi thao tác đọc/làm sạch/đóng gói đều đi qua `batch-worker` và `core-metadata`. Luôn gọi thu hồi `ObjectURL` khi unmount hoặc xóa item. |
| `redaction-canvas` | Giai đoạn 2 | Công cụ che vùng thủ công trên canvas: kéo chọn vùng chữ nhật, mặc định phủ đen (`#000000`) hoặc pixelate khối lớn (kèm giải thích trong UI vì sao **không** mặc định dùng blur do blur có thể bị đảo ngược một phần), hỗ trợ hoàn tác/làm lại (undo/redo) và điều hướng bàn phím; thực thi bắt buộc đúng thứ tự đường ống: **Che pixel trước → Encode pixel đã che → Xóa metadata (bao gồm thumbnail nhúng trong EXIF) → Tái xác minh đầu ra**. | `core-metadata`, `app-ui` | Nhận ảnh nguồn + danh sách vùng che (`RedactionBox[]`, kiểu `'blackout' | 'pixelate'`); xuất `Uint8Array` ảnh đã che pixel để chuyển qua `core-metadata` xóa toàn bộ metadata + thumbnail nhúng và chạy lại bước tái xác minh. |
| `local-detectors` | Giai đoạn 2 | Bộ gợi ý vùng nhạy cảm chạy 100% cục bộ trên trình duyệt: nhận diện QR/mã vạch (`BarcodeDetector` kèm fallback `jsqr`) và OCR (`tesseract.js` với worker, core WASM, dữ liệu `vie+eng` đóng gói cục bộ, `cacheMethod: 'none'`) kết hợp regex/heuristic cho dữ liệu nhạy cảm Việt Nam (SĐT VN, email, số CCCD 12 số, biển số xe VN, số tài khoản). **Chỉ gợi ý**, yêu cầu người dùng xác nhận từng vùng trước khi áp dụng che. | `redaction-canvas` | Nhận `ImageData` hoặc `Uint8Array` đã render; trả về `SuggestedRegion[]` (tọa độ hộp giới hạn, loại PII, mức độ tin cậy, text nhận diện đã che bớt khi hiển thị nếu cần). Không tự ghi đè ảnh khi chưa có xác nhận từ người dùng. |
| `pdf-cleaner` | Giai đoạn 2 | Làm sạch metadata PDF ở client bằng `pdf-lib`: xóa Document Info dictionary (`Title`, `Author`, `Subject`, `Keywords`, `Creator`, `Producer`, `CreationDate`, `ModDate`) và xóa Catalog `/Metadata` (XMP stream), lưu dạng non-incremental. Từ chối trung thực PDF có mã hóa/mật khẩu, và hiển thị cảnh báo minh bạch về giới hạn xử lý PDF phía client (EXIF bên trong ảnh nhúng, annotation, hidden layers, làm mất hiệu lực chữ ký số). | `batch-worker`, `app-ui` | Nhận PDF `Uint8Array`; trả về `PdfInspectResult` và `PdfCleanResult` (kèm danh sách hạn chế chưa thể đảm bảo loại bỏ hoàn toàn ở cấp nhị phân ảnh nhúng trong PDF). |
| `trust-and-pwa` | Giai đoạn 3 | Trang "Mô hình mối đe dọa" (liệt kê rõ rủi ro CleanShot bảo vệ được và rủi ro KHÔNG bảo vệ được: khuôn mặt, bối cảnh qua cửa sổ, tên cửa hàng, watermark ẩn nền tảng, so khớp ảnh bằng AI); trang "Tự kiểm chứng" (hướng dẫn mở DevTools → tab Network xác nhận không có request chứa ảnh + đọc và hiển thị chính sách CSP hiện hành của trang); cấu hình PWA chạy offline (`vite-plugin-pwa`, chỉ precache tài nguyên tĩnh của ứng dụng, **tuyệt đối không cache file người dùng**). | `app-ui` | Tích hợp vào điều hướng của `app-ui`; Service Worker chỉ cache static shell + WASM/tessdata của chính ứng dụng, bỏ qua hoàn toàn mọi blob URL hoặc dữ liệu người dùng. |

---

## Thứ tự xây dựng (Build Order)

```text
Giai đoạn 1 (Cốt lõi):
  core-metadata ──► batch-worker ──► app-ui

Giai đoạn 2 (Che vùng & Tài liệu):
  core-metadata + app-ui ──► redaction-canvas ──► local-detectors
  batch-worker + app-ui  ──► pdf-cleaner

Giai đoạn 3 (Minh bạch & Offline):
  app-ui ──► trust-and-pwa
```

- **Chốt chặn giữa các giai đoạn:** Chỉ chuyển sang Giai đoạn 2 khi Giai đoạn 1 vượt qua toàn bộ tiêu chí hoàn thành và các cổng kiểm tra trong `CONSTRAINTS.md`. Chỉ chuyển sang Giai đoạn 3 khi Giai đoạn 2 hoàn tất tương tự.
