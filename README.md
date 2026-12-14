# CleanShot (`exif_scrub`)

Công cụ web tĩnh chạy **100% trên trình duyệt** giúp người dùng Việt Nam kiểm tra, che thông tin nhạy cảm và xóa metadata (EXIF, XMP, IPTC, GPS, thumbnail nhúng) khỏi ảnh trước khi đăng lên mạng xã hội.

> **Trạng thái hiện tại:** Đã hoàn tất đặc tả & hợp đồng chất lượng; đang triển khai **Giai đoạn 1 (Lõi làm sạch metadata & giao diện kiểm tra/so sánh)**.

## Nguyên tắc bảo mật cốt lõi

1. **Ảnh không bao giờ rời khỏi trình duyệt:** Zero backend, zero CDN, zero Google Fonts, zero analytics. Áp dụng Content-Security-Policy nghiêm ngặt (`connect-src 'none'` ở Giai đoạn 1).
2. **Không lưu trữ dữ liệu người dùng:** Không ghi ảnh vào `localStorage`, `IndexedDB`, hay Cache Storage; thu hồi `URL.createObjectURL` ngay sau khi dùng.
3. **Tên file xuất ngẫu nhiên:** Sinh bằng `crypto.getRandomValues` để tránh lộ tên file gốc từ điện thoại/máy ảnh.
4. **Xóa metadata giữ nguyên chất lượng (Lossless):**
   - **JPEG:** Xóa trực tiếp các segment metadata (`APP1`, `APP13`, `COM`, `APP2` MPF) mà không mã hóa lại; nếu `Orientation ≠ 1`, tự động xoay vào pixel trước khi xóa EXIF.
   - **PNG:** Loại bỏ chunk `eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`.
   - **WebP:** Loại bỏ chunk `EXIF`, `XMP ` và cập nhật lại cờ `VP8X` + kích thước RIFF.
   - **HEIC/HEIF:** Giải mã cục bộ bằng WASM (`libheif-js`) sang JPEG sạch.
5. **Tái xác minh tự động:** Mỗi ảnh đầu ra được đọc lại để xác nhận `0` trường GPS, `0` trường thiết bị, `0` thumbnail nhúng.

## Lộ trình phát triển

- **Giai đoạn 1 (Đang triển khai):** Kéo thả hàng loạt, bảng "Ảnh của bạn đang để lộ gì" (Cao / Trung bình / Thấp), xóa lossless JPEG/PNG/WebP + HEIC client-side, so sánh Trước/Sau, tải đơn hoặc ZIP.
- **Giai đoạn 2 (Kế hoạch):** Công cụ che vùng thủ công (phủ đen / pixelate khối lớn — không mặc định blur), gợi ý cục bộ QR/mã vạch + OCR `vie+eng` (SĐT, email, CCCD, biển số xe, STK), làm sạch metadata PDF.
- **Giai đoạn 3 (Kế hoạch):** Trang Mô hình mối đe dọa, trang Tự kiểm chứng Network/CSP, PWA chạy offline.

## Tài liệu dự án

- [SPEC.md](SPEC.md) — Đặc tả kiến trúc, lựa chọn thư viện, rủi ro kỹ thuật và tiêu chí hoàn thành
- [spec/capability-map.md](spec/capability-map.md) — Bản đồ phân rã 7 module và phụ thuộc
- [CONSTRAINTS.md](CONSTRAINTS.md) — Hợp đồng chất lượng, ngưỡng kiểm chứng và Floor bảo mật
- [AGENTS.md](AGENTS.md) — Quy tắc triển khai theo giai đoạn

## Giấy phép

Phát hành theo [Giấy phép MIT](LICENSE).
