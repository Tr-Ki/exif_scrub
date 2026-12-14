# CleanShot (`exif_scrub`)

Công cụ web tĩnh chạy **100% trên trình duyệt** giúp người dùng Việt Nam kiểm tra dữ liệu ẩn, bảo vệ quyền riêng tư và xóa sạch metadata (GPS, model thiết bị, số serial, thời gian chụp, XMP, IPTC, thumbnail nhúng) khỏi ảnh trước khi đăng lên mạng xã hội.

> **Trạng thái:** Hoàn thành **Giai đoạn 1 (Cốt lõi)** — toàn bộ unit tests, độ phủ code, kiểm chứng độc lập `exiftool-vendored`, Playwright E2E Network/A11y/20MB+ Perf đều pass.

---

## Mục tiêu & Tính năng Giai đoạn 1

- **Nhập & xử lý hàng loạt trong Web Worker:** Kéo thả hoặc chọn nhiều ảnh (`JPEG`, `PNG`, `WebP`, `HEIC/HEIF`), xử lý mượt ảnh lớn **20 MB+** mà không đơ giao diện (giới hạn an toàn 100 MB / 100 MP).
- **Bảng "Ảnh của bạn đang để lộ gì":** Phân loại mức **Rủi ro cao / Trung bình / Thấp** kèm giải thích tiếng Việt dễ hiểu (hiển thị GPS dạng văn bản thuần, **tuyệt đối không nhúng bản đồ bên thứ ba**; phát hiện và cho phép xem thử thumbnail nhúng gốc nếu có).
- **So sánh Trước / Sau & Tái xác minh:** Hiển thị đối chiếu dung lượng, tên file ngẫu nhiên (`crypto.getRandomValues`), danh sách segment/chunk đã xóa, và huy hiệu xác minh tự động `"Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng"`.
- **Tải đơn hoặc tải ZIP cục bộ:** Đóng gói `.zip` phía client bằng `fflate` (chế độ Store không nén lại ảnh).
- **Trải nghiệm & Tiếp cận:** Hỗ trợ Dark Mode / Light Mode, giao diện responsive di động, đạt **0 lỗi critical/serious WCAG 2.2 AA** (kiểm tra bằng `@axe-core/playwright`).

---

## Quyết định thiết kế: Vì sao xóa segment/chunk trực tiếp thay vì re-encode bằng Canvas?

1. **Giữ nguyên chất lượng ảnh gốc (Lossless):** Nếu dùng `<canvas>.toDataURL()` / `toBlob()` cho mọi ảnh, ảnh JPEG sẽ bị giải nén và nén lại (tái lượng tử hóa), làm giảm độ nét và thay đổi dung lượng tệp. Với **JPEG (`Orientation = 1`)**, **PNG** và **WebP**, CleanShot phân tích cấu trúc nhị phân và xóa trực tiếp các khối metadata (`APP1`, `APP13`, `COM`, `APP2` MPF; `eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`; `EXIF`, `XMP ` + cập nhật bit cờ `VP8X` và độ dài RIFF), giữ nguyên từng byte dữ liệu ảnh nén.
2. **Xử lý đúng `Orientation ≠ 1`:** Nếu xóa EXIF của ảnh chụp dọc từ điện thoại (`Orientation = 6`, v.v.) mà không xoay pixel, ảnh đăng lên web sẽ bị nằm ngang hoặc lộn ngược. CleanShot tự phát hiện `Orientation > 1`, kiểm tra xem trình duyệt đã tự xoay `ImageBitmap` chưa (tránh xoay đúp), bake góc xoay đúng vào pixel ở chất lượng `95%`, rồi mới xóa toàn bộ EXIF và thumbnail nhúng.
3. **HEIC/HEIF & Canvas Fallback:** Ảnh HEIC được giải mã cục bộ bằng `libheif-js` (WASM nhúng sẵn, zero network `fetch`) sang JPEG sạch. Canvas re-encode chỉ dùng khi bắt buộc (HEIC, `Orientation > 1`, hoặc file lỗi cấu trúc nhẹ) và luôn báo rõ cho người dùng.

---

## Kiến trúc dự án (Giai đoạn 1)

```text
src/
├── core/               # Lõi xử lý thuần TypeScript (không phụ thuộc DOM)
│   ├── format.ts       # Nhận diện định dạng qua magic bytes
│   ├── filename.ts     # Sinh tên file ngẫu nhiên bằng crypto.getRandomValues
│   ├── inspect.ts      # Đọc metadata (exifr + WebP RIFF + raw marker scan)
│   ├── jpeg.ts         # Xóa segment lossless JPEG (phân biệt APP2 ICC vs MPF)
│   ├── png.ts          # Xóa chunk lossless PNG
│   ├── webp.ts         # Xóa chunk lossless WebP + cập nhật cờ VP8X & RIFF size
│   ├── orientation.ts  # Bake Orientation ≠ 1 + fallback canvas có cảnh báo
│   ├── heic.ts         # Giải mã HEIC/HEIF qua libheif-js WASM cục bộ
│   ├── verify.ts       # Tái xác minh đầu ra sau khi làm sạch
│   └── clean.ts        # Đường ống thống nhất inspect → strip/bake → verify
├── workers/            # Điều phối đa luồng & quản lý bộ nhớ
│   ├── clean.worker.ts # Web Worker xử lý ảnh không chặn UI
│   ├── batch.ts        # Hàng đợi (concurrency 1–2), ngưỡng dung lượng 50/100MB
│   ├── object-urls.ts  # Theo dõi và thu hồi toàn bộ URL.createObjectURL
│   └── zip.ts          # Đóng gói ZIP bằng fflate (Store mode)
└── ui/                 # Giao diện Preact + CSS Custom Properties (Light/Dark)
```

---

## Cách cài đặt, chạy và kiểm chứng

```bash
# Cài đặt phụ thuộc
npm install

# Chạy môi trường phát triển cục bộ
npm run dev

# Build bản tĩnh & chạy thử preview
npm run build
npm run preview

# Kiểm tra nhanh (TypeScript + ESLint + Floor Guard chống URL ngoài/storage/stub)
npm run check:fast

# Kiểm tra đầy đủ mức task (check:fast + Vitest coverage >= 80% + exiftool-vendored)
npm run check:task

# Kiểm chứng toàn diện (check:task + build + bundle budget <= 150kB + Playwright E2E + npm audit)
npm run check:full
```

---

## Mô hình mối đe dọa tóm tắt & Hạn chế đã biết

- **CleanShot bảo vệ chống lại:** Rò rỉ tọa độ GPS, model/serial máy ảnh, thời gian chụp, phần mềm chỉnh sửa, tên tác giả, **thumbnail nhúng trong EXIF** (thường sót ảnh gốc trước khi crop), rò rỉ tên file gốc, và rủi ro máy chủ lưu trữ ảnh (vì mọi bước chạy cục bộ với CSP `connect-src 'none'`).
- **CleanShot KHÔNG bảo vệ chống lại (ở Giai đoạn 1):** Thông tin nhạy cảm nằm **ngay trên điểm ảnh** (khuôn mặt, số điện thoại, CCCD, biển số xe, mã QR, bối cảnh qua cửa sổ, tên cửa hàng — sẽ có công cụ che thủ công + gợi ý OCR cục bộ ở **Giai đoạn 2**), watermark ẩn do nền tảng mạng xã hội chèn sau khi đăng, hoặc nhận diện bối cảnh bằng AI OSINT.
- **Hạn chế kỹ thuật đã biết:**
  - Nếu người dùng chọn *giữ* hồ sơ màu ICC (`stripIccProfile = false`), chunk ICC vẫn được giữ để đảm bảo màu sắc chính xác (có thể tiết lộ không gian màu màn hình thiết bị).
  - Ảnh HEIC và ảnh có `Orientation ≠ 1` bắt buộc phải mã hóa lại sang JPEG `95%` nên không còn là lossless tuyệt đối như JPEG `Orientation = 1`.
  - Trình duyệt di động có thể giới hạn RAM nếu tải đồng thời quá nhiều ảnh trên 50 MB; CleanShot tự giảm concurrency xuống `1` và từ chối an toàn file > 100 MB hoặc > 100 MP.

---

## Lộ trình tiếp theo

- **Giai đoạn 2:** Công cụ che vùng thủ công (phủ đen / pixelate khối lớn — không mặc định blur), gợi ý vùng nhạy cảm cục bộ (QR + OCR `vie+eng` phát hiện SĐT, email, CCCD 12 số, biển số xe, STK), làm sạch metadata PDF.
- **Giai đoạn 3:** Trang Mô hình mối đe dọa chi tiết, trang Tự kiểm chứng Network/CSP, PWA chạy offline.

---

## Tài liệu tham khảo nội bộ & Giấy phép

- [SPEC.md](SPEC.md) | [spec/capability-map.md](spec/capability-map.md) | [CONSTRAINTS.md](CONSTRAINTS.md) | [SECURITY.md](SECURITY.md)
- Phát hành theo [Giấy phép MIT](LICENSE).
