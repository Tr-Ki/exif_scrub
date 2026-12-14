# ExifScrub (`exif_scrub`)

Công cụ web tĩnh chạy **100% trên trình duyệt** giúp người dùng Việt Nam kiểm tra dữ liệu ẩn, bảo vệ quyền riêng tư và xóa sạch metadata (GPS, model thiết bị, số serial, thời gian chụp, XMP, IPTC, C2PA/JUMBF, thumbnail nhúng, dữ liệu nối đuôi) khỏi ảnh trước khi đăng lên mạng xã hội.

> **Trạng thái:** Hoàn thành **Giai đoạn 1, 2 & 3** (Allowlist EXIF/XMP/C2PA + Che pixel-first + PDF rewrite + QR/OCR cục bộ `vie+eng` + Trang Mô hình mối đe dọa + Trang Tự kiểm chứng + PWA chạy offline) — toàn bộ unit tests, độ phủ code, `exiftool-vendored`, trần bundle core & lazy, Playwright E2E (Network/A11y/Redaction/PDF/OCR/Offline) và `npm audit` đều pass.

## Trải nghiệm trực tiếp (Live Demo)

- **Web App (Vercel Production):** https://exif-scrub.vercel.app
- Mọi thao tác xử lý ảnh, che vùng nhạy cảm, xóa metadata PDF và quét QR/OCR đều chạy **100% cục bộ trên trình duyệt** dưới bộ HTTP security headers trong [`vercel.json`](vercel.json) (`Content-Security-Policy` khóa `connect-src 'none'`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`).
- Bạn có thể mở `DevTools -> tab Network` ngay trên link demo để tự xác nhận **không có bất kỳ request nào mang dữ liệu ảnh hay văn bản OCR ra ngoài**.

---

## Mục tiêu & Tính năng Giai đoạn 1

- **Nhập & xử lý hàng loạt trong Web Worker:** Kéo thả hoặc chọn nhiều ảnh (`JPEG`, `PNG`, `WebP`, `HEIC/HEIF`) và `PDF`, xử lý mượt tệp lớn **20 MB+** mà không đơ giao diện (giới hạn an toàn 100 MB / 100 MP).
- **Làm sạch metadata PDF (Viết lại tệp mới):** Đọc cấu trúc bằng `pdf-lib` (lazy chunk cục bộ) và viết lại toàn bộ sang tài liệu mới để xóa từ điển `Info` (`Author`, `Creator`, `Producer`, `Title`, ngày tạo/sửa), luồng `XMP Metadata`, lịch sử sửa đổi tăng dần (`incremental updates` / nhiều `%%EOF`), `JavaScript`/`OpenAction`/`AA`, tệp đính kèm (`EmbeddedFiles`), ảnh thu nhỏ trang (`Thumb`) và `Trailer ID`. Từ chối rõ ràng PDF có mật khẩu/mã hóa hoặc hỏng. **Lưu ý quan trọng:** Văn bản và hình ảnh hiển thị trực quan bên trong các trang PDF **vẫn giữ nguyên** — tính năng này chỉ xóa metadata cấu trúc của tệp PDF.
- **Bảng "Ảnh của bạn đang để lộ gì" & Bản đồ vị trí lộ ra ngoại tuyến:** Phân loại mức **Rủi ro cao / Trung bình / Thấp** kèm giải thích tiếng Việt dễ hiểu (hiển thị GPS dạng văn bản thuần, tuyệt đối không nhúng Google Maps, Maps API, `<iframe>` hay tile server bên thứ ba). Khi ảnh có GPS và người dùng chủ động mở bảng bản đồ, ExifScrub tải lazy chunk vector SVG **Natural Earth** (`offline-map-lazy`, **~144 kB gzip**, dưới trần 400 kB; nguồn: Natural Earth `ne_50m_admin_0_countries` & `ne_10m_admin_1_states_provinces_lines`, giấy phép **Public Domain**) để hiển thị chấm vị trí, vòng tròn sai số, thước tỷ lệ so sánh với kích thước 1 căn nhà (~12 m) / 1 con phố (~150 m) và giải thích phạm vi khu vực. Dữ liệu bản đồ đã được lược giản (ưu tiên độ chi tiết cho Việt Nam & Đông Nam Á) nên có thể thiếu chi tiết ranh giới nhỏ ở các khu vực ngoài Đông Nam Á. Liên kết tùy chọn *"Xem trên bản đồ trực tuyến (OpenStreetMap)"* chỉ mở tab mới (`rel="noopener noreferrer"`) khi người dùng tự bấm sau cảnh báo rõ và chỉ hiện với ảnh gốc còn GPS. Tọa độ chỉ lưu trong RAM của tab, không đưa vào URL hash hay `localStorage`.
- **Làm sạch theo cơ chế Danh sách trắng (Allowlist) thất bại đóng (Fail-Closed):** Chỉ giữ lại các segment/chunk thiết yếu để giải mã điểm ảnh & màu sắc, loại bỏ toàn bộ phần còn lại kể cả `APP3–APP12`, `APP11` (JUMBF/C2PA), `APP15`, thumbnail JFIF, chunk PNG/WebP lạ, sub-chunk ẩn trong frame `ANMF`, và mọi byte nối đuôi sau `EOI`/`IEND`/RIFF.
- **So sánh Trước / Sau & Tái xác minh:** Hiển thị đối chiếu dung lượng, tên file ngẫu nhiên `exif-scrub-<24hex>.<ext>` (`crypto.getRandomValues`), danh sách thành phần đã xóa, và huy hiệu xác minh độc lập `"Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng"`. Nếu tái xác minh thất bại, ExifScrub từ chối trả file bẩn (`VERIFICATION_FAILED`).
- **Tải đơn hoặc tải ZIP cục bộ:** Đóng gói `.zip` phía client (`exif-scrub-batch-<24hex>.zip`) bằng `fflate` (chế độ Store không nén lại ảnh).
- **Che vùng nhạy cảm thủ công (Pixel-first):** Kéo chuột, chạm trên điện thoại hoặc điều khiển bằng bàn phím để chọn vùng cần che; chỉ dùng **Phủ đen đặc (`#000000`)** hoặc **Pixelate khối lớn (`>= 16px`)** (không dùng làm mờ Gauss vì có thể bị đảo ngược một phần). Khi bấm áp dụng, ảnh mới được tạo lại hoàn toàn từ pixel đã che, chạy lại bộ lọc allowlist để xóa mọi metadata + thumbnail EXIF, và thu hồi ngay các bản xem trước chưa che khỏi RAM.
- **Gợi ý QR/mã vạch & OCR `vie+eng` cục bộ (Chỉ gợi ý, không tự che):** Quét QR/mã vạch qua `BarcodeDetector` (nếu trình duyệt hỗ trợ) kèm fallback `jsQR` cục bộ; OCR chạy bằng `tesseract.js-core` + dữ liệu `vie+eng` đóng gói cục bộ dạng **lazy chunk (~5.7 MB gzip)** trong Worker riêng dưới CSP `connect-src 'none'` (tuyệt đối không `fetch` CDN, không ghi log/storage văn bản OCR). Hệ thống gợi ý SĐT VN, email, CCCD 12 số, biển số xe VN và STK ngân hàng để **người dùng xác nhận từng vùng**.
- **Lưu ý tỉ lệ nhận diện nhầm / bỏ sót (OCR heuristic):**
  - *SĐT VN:* Cho phép dấu `.`/`-`/khoảng trắng; có thể sót nếu ảnh mờ khiến OCR đọc nhầm `0`/`O`.
  - *CCCD 12 số:* Kiểm tra mã tỉnh hợp lệ (`001`–`096`); có thể báo nhầm mã đơn/vận đơn dài 12 chữ số bắt đầu bằng `001`–`096`.
  - *STK ngân hàng:* Chỉ gợi ý số dài 8–16 chữ số nằm cạnh từ khóa ngữ cảnh (`STK`, `TK`, `tài khoản`, tên ngân hàng) để giảm báo nhầm giá tiền/ngày tháng.
- **Trang "Mô hình mối đe dọa" & "Tự kiểm chứng":** Công khai rõ ràng những gì ExifScrub bảo vệ và **không** bảo vệ (khuôn mặt, bối cảnh, watermark ẩn nền tảng, so khớp AI OSINT, chữ ký số PDF bị vô hiệu hóa khi viết lại tệp sạch, văn bản/ảnh bên trong trang PDF); hướng dẫn mở tab Network để tự kiểm chứng 0 request mang tệp ra ngoài và đọc CSP hiện hành từ thẻ `<meta>` (không gọi `fetch()`) kèm giải thích giới hạn `<meta>` vs HTTP header.
- **PWA chạy offline chỉ lưu mã tĩnh:** Service Worker ([`src/sw.ts`](src/sw.ts), xem [ADR-002](docs/adr/ADR-002-pwa-offline-static-cache.md)) chỉ cache HTML/JS/CSS tĩnh của vỏ ứng dụng, **không precache** gói OCR ~5.7 MB và **cấm tuyệt đối** lưu ảnh/PDF người dùng hay `blob:` URL vào Cache Storage.
- **Trải nghiệm & Tiếp cận:** Hỗ trợ Dark Mode / Light Mode, giao diện responsive di động, đạt **0 lỗi critical/serious WCAG 2.2 AA** (kiểm tra bằng `@axe-core/playwright`).

---

## Quyết định thiết kế: Allowlist nhị phân thay vì Canvas re-encode hay Denylist

1. **Giữ nguyên chất lượng ảnh gốc (Lossless):** Nếu dùng `<canvas>.toBlob()` cho mọi ảnh, ảnh JPEG sẽ bị giải nén và nén lại, làm giảm chất lượng và thay đổi dung lượng tệp. Với **JPEG (`Orientation = 1`)**, **PNG** và **WebP**, ExifScrub phân tích cấu trúc nhị phân và giữ nguyên từng byte dữ liệu điểm ảnh nén.
2. **Vì sao chọn Danh sách trắng (Allowlist) thay vì Danh sách đen (Denylist):** Danh sách đen dễ bỏ sót các khối dữ liệu mới hoặc độc quyền của hãng (như `APP11` JUMBF/C2PA xác thực nguồn gốc ảnh, `APP3–APP12`, `iDOT` của Apple, `caBX`/`prVW` trong PNG, `JUNK`/`LIST` trong WebP, thumbnail ẩn trong `APP0 JFIF`, hay ảnh phụ MPF/UltraHDR gain map nối sau `EOI`). Danh sách trắng chỉ giữ đúng các khối cần thiết để hiển thị ảnh (cộng hồ sơ màu ICC đã kiểm tra cấu trúc nếu người dùng chọn giữ) và tự động loại bỏ mọi thứ còn lại.
3. **Xử lý đúng `Orientation ≠ 1`:** ExifScrub phát hiện `Orientation > 1` trên JPEG, kiểm tra kích thước `SOF` trước khi giải mã (chống decompression bomb) và tránh xoay đúp với trình duyệt đã tự xoay `ImageBitmap`, sau đó bake góc xoay vào pixel ở chất lượng `95%` rồi mới chạy làm sạch và tái xác minh.
4. **HEIC/HEIF & Canvas Fallback:** Ảnh HEIC được giải mã cục bộ bằng `libheif-js` (WASM nhúng sẵn, zero network `fetch`) sang JPEG sạch. Canvas re-encode chỉ dùng khi bắt buộc (HEIC, `Orientation > 1`, hoặc container lỗi nhẹ có thể giải mã an toàn) và luôn báo rõ cho người dùng.

---

## Kiến trúc dự án (Giai đoạn 1)

```text
src/
├── core/               # Lõi xử lý thuần TypeScript (không phụ thuộc DOM)
│   ├── format.ts       # Nhận diện định dạng qua magic bytes
│   ├── filename.ts     # Sinh tên file ngẫu nhiên exif-scrub-* bằng crypto.getRandomValues
│   ├── inspect.ts      # Đọc metadata (exifr + WebP RIFF + raw marker scan)
│   ├── jpeg.ts         # Bộ lọc allowlist lossless JPEG (chuẩn hóa JFIF, lọc APP11/MPF/sau EOI)
│   ├── png.ts          # Bộ lọc allowlist lossless PNG + kiểm tra CRC-32 & chunk critical
│   ├── webp.ts         # Bộ lọc allowlist lossless WebP + lọc sub-chunk trong ANMF & RIFF size
│   ├── orientation.ts  # Kiểm tra kích thước trước giải mã + bake Orientation ≠ 1 + fallback canvas
│   ├── heic.ts         # Giải mã HEIC/HEIF qua libheif-js WASM cục bộ
│   ├── verify.ts       # Kiểm toán allowlist độc lập + exifr sau làm sạch (fail-closed)
│   └── clean.ts        # Đường ống thống nhất inspect → strip/bake → verify
├── workers/            # Điều phối đa luồng & quản lý bộ nhớ
│   ├── clean.worker.ts # Web Worker xử lý ảnh không chặn UI
│   ├── batch.ts        # Hàng đợi (concurrency 1–2), ngưỡng dung lượng 50/100MB
│   ├── object-urls.ts  # Theo dõi và thu hồi toàn bộ URL.createObjectURL
│   └── zip.ts          # Đóng gói ZIP exif-scrub-batch-* bằng fflate (Store mode)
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

- **ExifScrub bảo vệ chống lại:** Rò rỉ tọa độ GPS, model/serial máy ảnh, thời gian chụp, phần mềm chỉnh sửa, tên tác giả, manifest C2PA/JUMBF, dữ liệu nối sau `EOI`/`IEND`/RIFF (như gain map / ảnh phụ MPF), **thumbnail nhúng trong EXIF hoặc JFIF**, metadata/script/incremental updates trong PDF, dữ liệu QR/text nhạy cảm đã được người dùng che phủ, rò rỉ tên file gốc, và rủi ro máy chủ lưu trữ tệp (mọi bước chạy cục bộ với CSP `connect-src 'none'`).
- **ExifScrub KHÔNG bảo vệ chống lại:** Khuôn mặt, bối cảnh nhìn qua cửa sổ, tên cửa hàng, hình ảnh/văn bản và **tên font/subset nhúng** (`ABCDEF+FontName`, không thể xóa khỏi PDF nếu không rasterize trang), tệp PDF nén bất thường kiểu zip-bomb (`/ObjStm`/`FlateDecode` gây tràn RAM/treo tab cục bộ dù có ngưỡng 100 MB), thông tin nhạy cảm trên ảnh mà người dùng chưa che hoặc OCR bỏ sót do nghiêng/mờ (lưu ý xem trước gợi ý OCR hiện giữ vài ký tự đầu/cuối dạng `091***89` trong RAM để người dùng nhận diện vùng cần che, đồng thời xóa sạch bản văn bản OCR thô ngay sau khi khớp), watermark ẩn do nền tảng mạng xã hội chèn sau khi đăng, hoặc nhận diện bối cảnh bằng AI OSINT.
- **Hạn chế đã biết (cần lưu ý trung thực):**
  1. **Tệp HEIC thực tế từ iPhone chưa được kiểm chứng E2E trên trình duyệt:** Luồng giải mã `libheif-js` WASM hiện mới được kiểm thử ở mức unit test với mock `HeifDecoder` / khung RGBA và kiểm tra lỗi file hỏng, chưa chạy kiểm thử E2E với tệp `.heic` thật chụp từ iOS 17/18.
  2. **Kiểm chứng đa trình duyệt (Firefox / Safari):** Bộ kiểm thử Playwright E2E hiện mới chạy trên Chromium Desktop; chưa chạy kiểm chứng thực tế trên Firefox và Safari (đặc biệt hành vi `OffscreenCanvas` 2D trong Web Worker trên Safari cũ, dù đã có cơ chế fallback về luồng chính).
  3. **EXIF `Orientation` bên trong PNG/WebP:** Hiện tại cơ chế tự động bake góc xoay vào pixel trước khi xóa EXIF mới áp dụng cho **JPEG**; nếu tệp PNG (`eXIf`) hoặc WebP (`EXIF`) có cờ `Orientation ≠ 1`, việc xóa chunk EXIF có thể làm ảnh hiển thị theo hướng pixel thô chưa xoay.
  4. **Hồ sơ màu ICC tùy chọn (với ảnh không che vùng):** Nếu người dùng tắt tùy chọn *"Xóa luôn hồ sơ màu ICC"*, chunk ICC (đã kiểm tra danh sách trắng sRGB/Display P3) sẽ được giữ lại khi làm sạch ảnh thông thường; riêng ảnh đi qua quy trình che vùng pixel luôn ép xóa ICC.
  5. **Ngưỡng bộ nhớ & PDF nén kiểu zip-bomb / tên font PDF:** Ảnh trên 25 MB được xử lý tuần tự (concurrency = 1) và từ chối an toàn nếu vượt 100 MB hoặc 100 Megapixel; tuy nhiên PDF nén `/ObjStm` tỉ lệ cực cao dưới 100 MB vẫn có thể gây tốn RAM cục bộ, và tên font/subset nhúng trong PDF không thể loại bỏ nếu không rasterize trang.
  6. **Gói WASM HEIC phát sinh 2 bản trên đĩa khi build (`~1,402 kB`):** Do Vite đóng gói riêng hai đồ thị bundle cho **Web Worker** (`clean.worker.ts`) và **luồng chính** (`batch.ts` fallback khi Worker thiếu `OffscreenCanvas`), `dist/assets/` chứa hai file `heic-wasm-*.js` (`~701 kB` mỗi file); tuy nhiên trình duyệt người dùng thực tế chỉ tải tối đa **1 bản (`~701 kB` gzip)** theo ngữ cảnh chạy khi xử lý tệp HEIC.
  7. **Bản đồ ngoại tuyến đã lược giản ngoài Đông Nam Á:** Dữ liệu vector Natural Earth đóng gói cục bộ chỉ giữ đường biên quốc gia và tỉnh/thành mức khu vực (không hiển thị đường phố), và được lược giản mạnh hơn ngoài Đông Nam Á để giữ dung lượng `< 150 kB` gzip nên có thể thiếu chi tiết ranh giới/đảo nhỏ ở ngoài khu vực Đông Nam Á.

---

## Trạng thái các giai đoạn

- **Giai đoạn 1:** Lọc danh sách trắng (Allowlist) cấp byte JPEG/PNG/WebP/HEIC, bảng rủi ro, so sánh Trước/Sau, tải ZIP.
- **Giai đoạn 2:** Che vùng thủ công (phủ đen / pixelate khối lớn), làm sạch metadata PDF (làm mất chữ ký số & form tương tác), gợi ý QR + OCR cục bộ `vie+eng`.
- **Giai đoạn 3:** Trang Mô hình mối đe dọa, trang Tự kiểm chứng Network/CSP, PWA offline chỉ cache tài nguyên tĩnh.

---

## Tài liệu tham khảo nội bộ & Giấy phép

- [SPEC.md](SPEC.md) | [spec/capability-map.md](spec/capability-map.md) | [CONSTRAINTS.md](CONSTRAINTS.md) | [SECURITY.md](SECURITY.md) | [ADR-001](docs/adr/ADR-001-allowlist-bundle-ratchet.md) | [ADR-002](docs/adr/ADR-002-pwa-offline-static-cache.md)
- Phát hành theo [Giấy phép MIT](LICENSE).
