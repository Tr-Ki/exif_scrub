# Security Policy — ExifScrub (`exif_scrub`)

## Mô hình bảo mật cốt lõi

ExifScrub được thiết kế theo nguyên tắc **Zero-Network / Client-Only Privacy**:

1. **Không gửi dữ liệu ra ngoài:** Toàn bộ quy trình đọc, phân tích, xoay pixel, giải mã HEIC, xóa metadata theo danh sách trắng và đóng gói ZIP diễn ra trong RAM của trình duyệt và Web Worker cục bộ.
2. **Content-Security-Policy (CSP):**
   - Thẻ `<meta http-equiv="Content-Security-Policy">` trong `index.html` và cấu hình HTTP headers (`public/_headers`, `vercel.json`) áp dụng:
     `default-src 'self'; connect-src 'none'; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`
   - Directive `'wasm-unsafe-eval'` chỉ cấp quyền biên dịch WebAssembly nhúng cục bộ cho bộ giải mã HEIC (`libheif-js`), tuyệt đối không dùng `unsafe-eval` cho JavaScript.
3. **Không lưu trữ bền vững dữ liệu người dùng:** Không dùng `localStorage`, `sessionStorage`, `IndexedDB`, hay Cache Storage để lưu ảnh hoặc metadata. Mọi `ObjectURL` được quản lý qua `ObjectUrlRegistry` và thu hồi (`URL.revokeObjectURL`) khi xóa từng mục, xóa lô hoặc đóng trang (`beforeunload`).
4. **Xóa tên file gốc:** Tên tệp tải về được tạo mới hoàn toàn bằng `crypto.getRandomValues` (`exif-scrub-<24hex>.<ext>`).
5. **Tái xác minh thất bại đóng (Fail-Closed):** Đầu ra được kiểm toán độc lập theo danh sách trắng segment/chunk và `exifr`; nếu phát hiện bất kỳ dấu hiệu metadata hoặc dữ liệu nối đuôi nào còn sót, ExifScrub từ chối trả về tệp đó.

## Tự kiểm chứng độc lập

- Kiểm tra không có URL ngoài / storage API: `node scripts/floor-guard.mjs`
- Kiểm tra file đầu ra bằng ExifTool độc lập: `npm run verify:exiftool`
- Kiểm tra Network & Console trên trình duyệt Chromium thật: `npm run test:e2e`

## Báo cáo lỗ hổng bảo mật

Nếu bạn phát hiện trường hợp ảnh đầu ra còn sót metadata, rò rỉ `ObjectURL`, hoặc lỗ hổng vượt qua CSP, vui lòng mở issue kèm ảnh mẫu tổng hợp (không dùng ảnh chứa dữ liệu cá nhân thật) hoặc liên hệ trực tiếp qua hồ sơ GitHub của tác giả (`@Tr-Ki`).
