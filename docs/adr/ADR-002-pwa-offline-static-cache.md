# ADR-002: PWA Static-Only Offline Cache & Floor-Guard Exception (`EXC-001`)

- **Ngày:** 2026-12-14
- **Trạng thái:** Đã phê duyệt (Giai đoạn 3C)

## Bối cảnh

Người dùng muốn dùng **ExifScrub** ngoại tuyến (PWA offline) trên điện thoại/máy tính mà vẫn giữ vững lời hứa bảo mật cốt lõi: **không bao giờ lưu ảnh, PDF, bản xem trước hay dữ liệu nhạy cảm của người dùng vào bộ nhớ bền vững** (`localStorage`, `sessionStorage`, `indexedDB`, hay `Cache Storage`).

Đồng thời, bộ nhận diện OCR `vie+eng` có dung lượng ~`5.72 MB` gzip (~`9.9 MB` JS); việc tự động precache khối dữ liệu này ngay lần mở trang đầu tiên sẽ gây tốn băng thông không cần thiết cho đa số người dùng chỉ cần xóa EXIF hoặc che vùng thủ công.

## Quyết định

1. **Cho phép `caches.open` DUY NHẤT tại `src/sw.ts` (`EXC-001` trong `CONSTRAINTS.md`):**
   - `scripts/floor-guard.mjs` vẫn chặn tuyệt đối `localStorage`, `sessionStorage`, `indexedDB` trên toàn bộ `src/`, và chặn `caches.open` ở tất cả các file khác ngoài `src/sw.ts`.
2. **Chỉ precache vỏ tĩnh cốt lõi (App Shell):**
   - Khi Service Worker `install`, `src/sw.ts` chỉ lưu `/`, `/index.html`, `/manifest.webmanifest`, `/icon.svg`, và các asset cốt lõi (`/assets/index-*.js`, `/assets/index-*.css`, `/assets/clean.worker-*.js`).
   - **Không precache** các lazy chunk (`ocr-lazy-*`, `ocr.worker-*`, `heic-wasm-*`, `pdf-lazy-*`, `jsqr-lazy-*`). Các chunk OCR chỉ được đưa vào cache **sau khi người dùng chủ động bấm kích hoạt OCR** trong khi đang trực tuyến.
3. **Danh sách trắng phản hồi (Strict Static Response Allowlist):**
   - Service Worker chỉ cache request `GET` cùng `origin`, đường dẫn thuộc vỏ tĩnh hoặc `/assets/*.js|css|svg`, `response.type === 'basic'`, và từ chối mọi `Content-Type` ảnh raster (`image/*` trừ `svg`) hoặc `application/pdf`, cũng như bỏ qua hoàn toàn `blob:` và `data:`.
4. **Phân tách CSP giữa trang web và `/sw.js`:**
   - Tài liệu HTML chính và toàn bộ ứng dụng vẫn giữ `connect-src 'none'`.
   - Riêng route `/sw.js` trong `vercel.json` và `public/_headers` được gán `Content-Security-Policy: default-src 'self'; connect-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'` để Service Worker được phép cập nhật tệp build tĩnh từ chính origin khi cài đặt/cập nhật PWA.

## Hệ quả

- ExifScrub hoạt động đầy đủ khi mất mạng (mở trang, xóa metadata JPEG/PNG/WebP và che vùng thủ công bằng Phủ đen/Pixelate) mà không làm phình dung lượng precache ban đầu thêm ~`5.7 MB`.
- Câu cam kết trên UI phải phân biệt rõ: **tệp/ảnh của người dùng chỉ nằm trong RAM và không bao giờ được cache**, còn **mã tĩnh của ứng dụng** được lưu đệm cục bộ để chạy offline.
