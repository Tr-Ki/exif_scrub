# Spec: CleanShot — V1 (Phased Delivery: Phase 1 → 2 → 3)

- **Trạng thái:** Approved (Phase 1 active) — đã chốt các quyết định kỹ thuật mặc định cùng người dùng
- **Tài liệu liên quan:** [spec/capability-map.md](spec/capability-map.md) | [CONSTRAINTS.md](CONSTRAINTS.md) | [AGENTS.md](AGENTS.md)

---

## 0. Giả định ban đầu (Assumptions Surfaced Upfront)

Trước khi viết code, các giả định kỹ thuật sau được đặt ra để người dùng xác nhận hoặc điều chỉnh:

1. **Framework UI:** Dùng **Preact** (`~4 kB` gzipped) + TypeScript strict + CSS thuần với CSS Custom Properties (thay vì Vanilla DOM thủ công) để quản lý an toàn trạng thái phức tạp (hàng đợi batch, danh sách `ObjectURL` cần thu hồi, lịch sử undo/redo khi che vùng, trạng thái ARIA cho trình đọc màn hình) mà vẫn giữ bundle cực nhẹ.
2. **Trình duyệt mục tiêu:** Các trình duyệt hiện đại (Chromium, Firefox, Safari bản mới trên desktop và di động) có hỗ trợ Web Worker, WebAssembly, `crypto.getRandomValues`, `createImageBitmap`, và `OffscreenCanvas` (có fallback về Canvas luồng chính nếu Safari cũ không hỗ trợ `OffscreenCanvas` 2D trong Worker).
3. **Nền tảng deploy tĩnh:** Hỗ trợ deploy dạng static site lên Cloudflare Pages / Netlify (qua `public/_headers`) và Vercel (qua `vercel.json`), đồng thời nhúng thẻ `<meta http-equiv="Content-Security-Policy">` ngay trong `index.html` để chính sách CSP vẫn có hiệu lực khi mở từ máy chủ tĩnh đơn giản (`vite preview`).
4. **Ngưỡng kích thước ảnh:**
   - Xử lý mượt ảnh **20 MB+** trong Web Worker mà không làm đơ UI.
   - Cảnh báo người dùng khi file đơn lẻ **> 50 MB** (nguy cơ tràn RAM trên thiết bị di động).
   - Từ chối an toàn với thông báo tiếng Việt rõ ràng nếu file **> 100 MB** hoặc kích thước giải mã vượt ngưỡng an toàn bộ nhớ canvas (**> 100 Megapixel** hoặc **> 16.384 px** mỗi chiều, tùy giới hạn trình duyệt).
5. **Chính sách không lưu trữ:** Không lưu ảnh, metadata hay lịch sử xử lý vào `localStorage`, `sessionStorage`, `IndexedDB`, hay Cache Storage. Ngay cả lựa chọn giao diện sáng/tối (`light`/`dark`) mặc định theo `prefers-color-scheme` và giữ trong state phiên làm việc (không bắt buộc ghi `localStorage` để giữ trạng thái "zero storage footprint" tuyệt đối).

---

## 1. Mục tiêu & Phạm vi theo Giai đoạn (Objective & Phased Scope)

### 1.1. Mục tiêu sản phẩm
**CleanShot** là ứng dụng web tĩnh chạy 100% trên trình duyệt giúp người dùng Việt Nam:
1. Kiểm tra ảnh đang để lộ những dữ liệu nhạy cảm nào (tọa độ GPS, tên máy/model, số serial, thời gian chụp, phần mềm chỉnh sửa, tác giả, thumbnail nhúng).
2. Che thông tin nhạy cảm bằng phương pháp an toàn (phủ đen hoặc pixelate khối lớn, có gợi ý cục bộ QR/CCCD/SĐT/biển số xe/STK).
3. Xóa sạch metadata theo phương pháp **giữ nguyên chất lượng (lossless segment/chunk stripping)** với ảnh không cần xoay/che, và đảm bảo **thứ tự xử lý an toàn tuyệt đối** (che pixel trước → xóa metadata + thumbnail nhúng sau → tái xác minh đầu ra).

Chất lượng mục tiêu: Sản phẩm hoàn chỉnh, minh bạch, có kiểm chứng tự động và độc lập (`exiftool`, Playwright network audit, axe-core), đủ tiêu chuẩn đưa vào portfolio an toàn thông tin. **Ưu tiên đúng và an toàn hơn nhiều tính năng.**

### 1.2. Nguyên tắc bảo mật bắt buộc (Security Principles — Ưu tiên cao nhất)
1. **Không rời khỏi trình duyệt & CSP chặt:** Mọi xử lý diễn ra cục bộ. Áp dụng CSP qua `<meta>` và header deploy (`_headers` / `vercel.json`):
   - Giai đoạn 1: `default-src 'self'; connect-src 'none'; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` *(ghi chú: `'wasm-unsafe-eval'` là directive tối thiểu bắt buộc để trình duyệt thực thi WebAssembly nhúng của `libheif-js` mà không cần `unsafe-eval` cho JavaScript; xem Câu hỏi mở #2 cho chiến lược `connect-src` khi sang Giai đoạn 2 với OCR `tesseract.js`)*.
2. **Không lưu trữ dữ liệu người dùng:** Cấm ghi ảnh/metadata vào `localStorage`, `IndexedDB`, `sessionStorage`, hoặc Cache Storage. Mọi `URL.createObjectURL` phải được theo dõi và gọi `URL.revokeObjectURL` ngay khi ảnh bị xóa, kết thúc phiên, hoặc chuyển lô xử lý mới.
3. **Tên file xuất ngẫu nhiên:** Sử dụng `crypto.getRandomValues` để sinh tên file mới (ví dụ `cleanshot-<16-hex-chars>.<ext>`), tuyệt đối không giữ tên file gốc (tránh lộ tên sự kiện, ngày giờ hoặc tên người từ tên file gốc của điện thoại/máy ảnh).
4. **Thứ tự xử lý đúng (Bắt buộc):**
   - **Nếu có che vùng hoặc xoay Orientation ≠ 1:** Che vùng nhạy cảm (hoặc bake xoay) lên pixel trước → Encode ảnh mới từ pixel đã xử lý → Xóa toàn bộ metadata (bao gồm **thumbnail nhúng trong EXIF** vốn có thể còn giữ ảnh gốc chưa che) → Tự đọc lại file đầu ra để tái xác minh.
   - **Nếu không che vùng và Orientation = 1:** Xóa trực tiếp các segment/chunk metadata ở cấp byte (lossless) → Tự đọc lại file đầu ra để tái xác minh.
5. **Không dùng làm mờ (blur) làm mặc định:** Làm mờ có thể bị đảo ngược một phần bằng thuật toán giải chập/tái tạo. Mặc định chỉ cung cấp **Phủ đen (Solid Blackout)** và **Pixelate khối lớn (Large-block Pixelation)**, đồng thời giải thích ngắn gọn lý do bằng tiếng Việt ngay trên giao diện công cụ che.

### 1.3. Phạm vi tính năng theo từng giai đoạn

#### Giai đoạn 1 — Cốt lõi (Làm thật chắc trước khi sang Giai đoạn 2)
- **Nhập & Xuất hàng loạt:** Kéo thả hoặc chọn nhiều ảnh (JPEG, PNG, WebP, HEIC/HEIF), xử lý trong Web Worker không đơ UI, tải riêng từng ảnh hoặc tải trọn bộ thành file `.zip` (`fflate`).
- **Bảng "Ảnh của bạn đang để lộ gì":**
  - Phân tích bằng `exifr`: GPS (hiển thị tọa độ văn bản `Lat, Lng`, **KHÔNG** nhúng bản đồ bên thứ ba), model/hãng thiết bị, số serial/lens serial, thời gian chụp (`DateTimeOriginal` / `CreateDate`), phần mềm, tên tác giả/bản quyền, và cảnh báo rõ nếu phát hiện **thumbnail nhúng trong EXIF**.
  - Gắn mức cảnh báo **Cao / Trung bình / Thấp** kèm giải thích tiếng Việt dễ hiểu (ví dụ: GPS ở mức Cao vì lộ vị trí nhà riêng/nơi làm việc; model thiết bị ở mức Trung bình vì hỗ trợ định danh thiết bị...).
- **Xóa metadata theo chuẩn kỹ thuật cố định:**
  - **JPEG:** Xóa trực tiếp segment `APP1` (EXIF/XMP), `APP13` (IPTC), `COM` (comment), `APP2` MPF (Multi-Picture Format chứa thumbnail phụ), và `APP2` ICC Profile **nếu người dùng chọn xóa** (mặc định có tùy chọn bật/tắt giữ ICC để không lệch màu, giải thích rõ đánh đổi); giữ nguyên `APP0` (JFIF), `APP14` (Adobe) và dữ liệu ảnh gốc (`SOF`, `DHT`, `DQT`, `SOS`) để **không mã hóa lại**. Nếu EXIF `Orientation` ≠ 1: bake xoay vào pixel bằng canvas chất lượng cao (`0.95`), thông báo rõ cho người dùng, rồi mới xóa toàn bộ metadata.
  - **PNG:** Duyệt các chunk theo chuẩn PNG (`Length + Type + Data + CRC`), loại bỏ `eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME` (giữ nguyên `IHDR`, `PLTE`, `IDAT`, `IEND` và các chunk màu `sRGB`/`gAMA`/`cHRM` an toàn, hoặc xóa `iCCP` nếu người dùng chọn xóa hồ sơ màu).
  - **WebP:** Duyệt các chunk RIFF, loại bỏ `EXIF` và `XMP ` (chú ý byte padding chẵn của RIFF), cập nhật lại cờ `EXIF` (bit 3) và `XMP` (bit 2) trong chunk `VP8X` và cập nhật tổng kích thước RIFF header để file luôn hợp lệ.
  - **HEIC/HEIF:** Giải mã cục bộ trên client bằng `libheif-js` (WASM) sang JPEG chất lượng cao (`0.95`), sau đó chạy quy trình xóa metadata và tái xác minh. Thông báo rõ cho người dùng rằng HEIC được chuyển sang JPEG sạch.
  - **Canvas fallback:** Chỉ dùng khi cấu trúc binary bị lỗi nhẹ không thể parse segment an toàn, và **bắt buộc hiển thị cảnh báo cho người dùng biết chất lượng có thể giảm**.
- **Tái xác minh & So sánh Trước/Sau:**
  - Sau khi làm sạch, tự chạy `exifr` (và kiểm tra sự tồn tại segment/chunk metadata) trên chính `Uint8Array` đầu ra.
  - Hiển thị huy hiệu xác minh cụ thể, ví dụ: `"Đã xác minh: 0 trường GPS, 0 trường thiết bị, 0 thumbnail nhúng"`.
  - Giao diện so sánh Trước / Sau (ảnh hiển thị, dung lượng, bảng trường metadata trước vs sau).
- **Trạng thái & Khả năng tiếp cận:** Trạng thái `Đang chờ / Đang xử lý / Thành công / Lỗi` (file hỏng, định dạng không hỗ trợ, file quá lớn); dark mode; responsive di động; điều hướng bàn phím đầy đủ, độ tương phản WCAG 2.2 AA, đầy đủ `aria-label` / `aria-live`.

#### Giai đoạn 2 — Che vùng thủ công, Gợi ý tự động cục bộ & PDF
- **Công cụ che vùng thủ công (`redaction-canvas`):**
  - Vẽ vùng chữ nhật bằng chuột, cảm ứng (touch), hoặc điều chỉnh qua bàn phím.
  - Hai chế độ: **Phủ đen đặc** (mặc định) và **Pixelate khối lớn** (kích thước khối tối thiểu đảm bảo không đọc lại được ký tự), kèm giải thích tại sao không dùng blur.
  - Hoàn tác / Làm lại (Undo / Redo), xóa từng vùng chọn.
  - Thực thi đúng thứ tự: **Che pixel → Encode → Xóa metadata + thumbnail EXIF → Tái xác minh**.
- **Gợi ý vùng nhạy cảm tự động cục bộ (`local-detectors`):**
  - Quét QR / mã vạch: dùng `BarcodeDetector` (khi trình duyệt hỗ trợ) kết hợp fallback cục bộ `jsqr` (và tùy chọn mở rộng mã vạch 1D theo Câu hỏi mở #3).
  - OCR cục bộ bằng `tesseract.js` với worker, core WASM và dữ liệu ngôn ngữ `vie + eng` đóng gói **100% cục bộ** (`cacheMethod: 'none'`, không tải bất kỳ file nào từ CDN). Chỉ tải mô hình OCR khi người dùng bấm "Quét gợi ý tự động" để không làm nặng lần mở trang đầu.
  - Bộ lọc mẫu Việt Nam trên text + bounding box từ OCR: số điện thoại VN (`03x/05x/07x/08x/09x/+84...`), email, số CCCD 12 chữ số (có ngữ cảnh/lọc bớt nhiễu), biển số xe VN (ô tô & xe máy), số tài khoản ngân hàng (khi đi kèm từ khóa ngữ cảnh như `STK`, `TK`, tên ngân hàng phổ biến hoặc chuỗi số dài).
  - **Cơ chế an toàn:** Chỉ hiển thị dạng **đề xuất (Pending Suggestions)** với khung nét đứt để người dùng duyệt (Chấp nhận / Bỏ qua / Chỉnh lại khung) trước khi áp dụng che.
- **Làm sạch metadata PDF (`pdf-cleaner`):**
  - Dùng `pdf-lib` xóa Document Info (`Title`, `Author`, `Subject`, `Keywords`, `Creator`, `Producer`, `CreationDate`, `ModDate`) và XMP `/Metadata` ở Catalog, lưu non-incremental (`useObjectStreams: false` hoặc tái ghi bảng xref sạch).
  - **Trung thực kỹ thuật:** Từ chối PDF mã hóa/có mật khẩu với thông báo rõ ràng; hiển thị bảng lưu ý những phần **không thể đảm bảo sạch hoàn toàn ở client** (ví dụ: EXIF nằm sâu bên trong ảnh nhúng dạng XObject không được giải nén lại, annotation, nội dung ẩn/layer, hoặc chữ ký số sẽ bị vô hiệu hóa khi sửa file).

#### Giai đoạn 3 — Minh bạch bảo mật & PWA Offline
- **Trang "Mô hình mối đe dọa" (Threat Model):** Giải thích bằng tiếng Việt rõ ràng những gì CleanShot **bảo vệ được** (metadata EXIF/GPS/Serial/Thumbnail, thông tin đã phủ đen/pixelate không khôi phục được, không gửi ảnh ra ngoài) và những gì CleanShot **KHÔNG bảo vệ được** (khuôn mặt/đặc điểm nhận dạng chưa che, bối cảnh phản chiếu qua kính/cửa sổ, biển hiệu tên cửa hàng/đường phố, watermark ẩn / steganography do nền tảng chèn sau khi tải lên, nhận diện/so khớp ảnh bằng AI OSINT).
- **Trang "Tự kiểm chứng" (Self-Verification):** Hướng dẫn từng bước cho người dùng phổ thông & chuyên gia mở DevTools → tab Network (lọc Fetch/XHR/Img/All) để tự kiểm chứng 0 request chứa ảnh ra ngoài, đồng thời đọc và hiển thị cấu hình **Content-Security-Policy hiện hành** đang áp dụng trên trình duyệt.
- **PWA chạy offline (`trust-and-pwa`):** Cấu hình `vite-plugin-pwa` để precache tài nguyên ứng dụng (HTML, JS, CSS, WASM, `vie+eng` tessdata). Kiểm chứng tắt mạng (Offline mode) vẫn xử lý ảnh và quét OCR bình thường. Service Worker **tuyệt đối không cache bất kỳ ảnh hay blob URL nào của người dùng**.

---

## 2. Kế hoạch kỹ thuật trước khi code (Bước 0)

### 2.1. Danh sách thư viện & Lý do chọn

| Thư viện | Giai đoạn | Vai trò | Lý do chọn & Ghi chú bảo mật/cục bộ |
|---|---|---|---|
| `vite` + `typescript` | GĐ 1 | Build tool & ngôn ngữ | Build tĩnh gọn, hỗ trợ Web Worker + WASM tốt, type safety nghiêm ngặt (`strict: true`). |
| `preact` | GĐ 1 | UI framework (~4 kB gzip) | Rất nhẹ, không kéo theo runtime lớn, giúp quản lý state hàng loạt/undo-redo/ARIA sạch sẽ hơn vanilla DOM. |
| `exifr` | GĐ 1 | Đọc & tái xác minh metadata | Hỗ trợ đọc JPEG (EXIF, XMP, IPTC, ICC, GPS, Thumbnail), PNG, WebP, HEIC nhanh, chạy tốt trong Worker. |
| **Bộ xử lý nhị phân tự viết (Pure TS)** | GĐ 1 | Xóa metadata lossless JPEG/PNG/WebP | Kiểm soát chính xác từng byte/segment/chunk, không phụ thuộc thư viện nặng hay có lỗ hổng ẩn, xử lý chuẩn `APP2` MPF vs ICC và cờ `VP8X` của WebP. |
| `libheif-js` | GĐ 1 | Giải mã HEIC/HEIF sang pixel ở client | Đóng gói cục bộ bản WASM (`wasm-bundle`), không cần backend. |
| `fflate` | GĐ 1 | Nén/đóng gói `.zip` phía client | Cực nhẹ (~8 kB), nhanh, hỗ trợ chế độ Store (`level: 0`) để gộp ảnh đã sạch vào ZIP tức thì không tốn CPU nén lại ảnh. |
| `jsqr` (+ `BarcodeDetector`) | GĐ 2 | Quét mã QR cục bộ (fallback cross-browser) | `BarcodeDetector` chưa có trên Firefox/Safari Desktop; `jsqr` chạy 100% JS thuần cục bộ, không cần tải model ngoài. |
| `tesseract.js` + `tesseract.js-core` + `tessdata_fast` (`vie`, `eng`) | GĐ 2 | OCR cục bộ phát hiện văn bản nhạy cảm | Phổ biến nhất cho OCR client-side hỗ trợ tiếng Việt có dấu (`vie`). Bắt buộc copy `worker.min.js`, core `.wasm`/`.js`, và `vie.traineddata.gz` + `eng.traineddata.gz` vào `public/tesseract/` và cấu hình `workerPath`, `corePath`, `langPath` trỏ cục bộ, `cacheMethod: 'none'`. |
| `pdf-lib` | GĐ 2 | Đọc & xóa metadata PDF | Chạy JS thuần ở client, xử lý được Document Info và Catalog Metadata mà không cần server. |
| `vite-plugin-pwa` (Workbox) | GĐ 3 | Tạo Service Worker offline | Đóng gói danh sách tài nguyên tĩnh lúc build (`generateSW`), cấu hình loại trừ mọi request không phải static asset. |
| `vitest`, `@vitest/coverage-v8`, `playwright`, `@axe-core/playwright`, `exiftool-vendored`, `eslint` | Dev / Test | Kiểm thử tự động, độc lập & chất lượng | Đảm bảo unit test, coverage, kiểm chứng độc lập bằng `exiftool`, kiểm tra zero-network-leak trên trình duyệt thật và WCAG 2.2 AA. |

### 2.2. Rủi ro kỹ thuật & Phương án giảm thiểu

| # | Rủi ro kỹ thuật | Tác động | Phương án giảm thiểu |
|---|---|---|---|
| 1 | **Xung đột CSP `connect-src 'none'` với WASM & OCR `traineddata`** | Trình duyệt chặn `fetch()` tải `.wasm` hoặc `.traineddata.gz` ngay cả từ cùng origin (`'self'`) nếu `connect-src 'none'`. | **GĐ 1:** Dùng `libheif-js/wasm-bundle` (nhúng bytes WASM vào JS, khởi tạo trực tiếp qua `WebAssembly.instantiate`, chỉ cần `script-src 'self' 'wasm-unsafe-eval'`, giữ nguyên `connect-src 'none'`). **GĐ 2:** Xem Câu hỏi mở #2 — chọn giữa `connect-src 'self'` (vẫn chặn 100% domain ngoài) hoặc nhúng `traineddata` + core dưới dạng JS/Uint8Array module import để giữ `connect-src 'none'` tuyệt đối. |
| 2 | **JPEG `APP2` dùng chung cho ICC Profile và MPF (thumbnail đa khung hình)** | Xóa nhầm ICC gây lệch màu ảnh dải màu rộng (Display P3), hoặc giữ nhầm `APP2` MPF làm sót thumbnail ảnh gốc. | Phân tích 12 byte đầu payload của `APP2`: chỉ giữ khi bắt đầu bằng `ICC_PROFILE\0` **và** người dùng bật tùy chọn giữ ICC; luôn xóa `MPF\0` và mọi `APP2` khác. |
| 3 | **JPEG `Orientation ≠ 1` bị lật ảnh sau khi xóa EXIF** | Ảnh chụp dọc từ điện thoại bị xoay ngang 90° hoặc lộn ngược sau khi xóa tag `Orientation`. | Phát hiện `Orientation !== 1` trước khi xóa; dùng `createImageBitmap` + `OffscreenCanvas` (hoặc canvas fallback) vẽ lại pixel đã xoay đúng chiều, xuất JPEG quality `0.95`, thông báo rõ cho người dùng, rồi mới chạy stripper + verify. Kiểm tra kỹ hành vi xoay ảnh của trình duyệt (tránh xoay đúp 2 lần khi `imageOrientation: 'from-image'`). |
| 4 | **Hỏng file WebP khi xóa chunk `EXIF`/`XMP `** | Nếu xóa chunk mà không sửa bit cờ trong `VP8X` và kích thước tổng RIFF, nhiều trình duyệt/app không mở được ảnh. | Cập nhật chính xác byte cờ tại `VP8X` (tắt bit `0x08` cho EXIF và bit `0x04` cho XMP), bảo toàn bit Alpha/Animation/ICC (nếu giữ), căn lề padding 2-byte cho mọi chunk RIFF, và tính lại `RIFF size = totalBytes - 8`. Viết unit test decode lại WebP sau khi xóa. |
| 5 | **Tràn RAM / đơ UI với ảnh 20MB+ hoặc ảnh độ phân giải cực lớn** | Tab trình duyệt crash trên điện thoại nếu giải mã nhiều ảnh lớn cùng lúc. | Đưa toàn bộ decode/strip vào Web Worker; giới hạn hàng đợi `concurrency = 2` (hoặc `1` với ảnh > 25MB); giải phóng `ImageBitmap.close()` và `URL.revokeObjectURL()` ngay sau mỗi bước. |
| 6 | **Giới hạn làm sạch metadata PDF ở client** | `pdf-lib` xóa Info & XMP cấp tài liệu, nhưng **không** tự động bóc EXIF nằm bên trong ảnh JPEG đã nhúng sẵn trong PDF stream. | Ghi rõ trong `SPEC.md`, `README.md`, và ngay trên UI kết quả PDF: CleanShot xóa metadata cấp tài liệu PDF; nếu cần xóa EXIF của từng ảnh bên trong PDF, người dùng cần xuất ảnh và làm sạch trước khi tạo PDF. |
| 7 | **Dung lượng & độ chính xác OCR `vie+eng`** | File `traineddata` quá nặng làm chậm trang; regex dễ nhận nhầm số ngẫu nhiên thành CCCD/STK. | Dùng bộ `tessdata_fast` (`vie` + `eng`, tổng ~3–4 MB nén `.gz`), chỉ tải khi người dùng bấm quét gợi ý; kết hợp kiểm tra ngữ cảnh + bounding box và **chỉ gợi ý để người dùng duyệt trước khi che**. |

---

## 3. Lệnh thực thi (Commands)

```bash
# Phát triển cục bộ
npm run dev                 # Chạy Vite dev server (chỉ lắng nghe localhost)
npm run build               # Kiểm tra TypeScript + build static bundle vào dist/
npm run preview             # Chạy thử bản build tĩnh dist/

# Kiểm tra chất lượng & bảo mật (khớp CONSTRAINTS.md)
npm run typecheck           # tsc --noEmit
npm run lint                # eslint .
npm run test                # vitest run
npm run test:coverage       # vitest run --coverage
npm run verify:exiftool     # node scripts/verify-exiftool.mjs (kiểm tra file sạch bằng exiftool độc lập)
npm run test:e2e            # playwright test (luồng chính, network zero-leak audit, axe-core a11y)

# Tổng hợp cổng kiểm tra
npm run check:fast          # typecheck && lint && node scripts/floor-guard.mjs
npm run check:task          # check:fast && test:coverage && verify:exiftool
npm run check:full          # check:task && build && test:e2e && npm audit --audit-level=high
```

---

## 4. Cấu trúc thư mục dự kiến (Project Structure)

```text
cleanshot/
├── index.html                  # CSP <meta>, title, root mount (0 external URLs)
├── package.json
├── tsconfig.json
├── vite.config.ts
├── vercel.json                 # Header bảo mật & CSP cho Vercel deploy
├── public/
│   ├── _headers                # Header bảo mật & CSP cho Cloudflare Pages / Netlify
│   └── tesseract/              # (GĐ 2) worker, core wasm, vie.traineddata.gz, eng.traineddata.gz cục bộ
├── src/
│   ├── main.tsx                # Entry point Preact
│   ├── core/
│   │   ├── types.ts            # Kiểu dữ liệu dùng chung, ErrorCode, CleanResult
│   │   ├── filename.ts         # Sinh tên file ngẫu nhiên bằng crypto.getRandomValues
│   │   ├── inspect.ts          # Đọc metadata bằng exifr & phân loại mức độ rủi ro
│   │   ├── verify.ts           # Tái xác minh đầu ra sau khi làm sạch
│   │   ├── jpeg.ts             # Bộ xóa segment lossless JPEG + nhận diện APP2 MPF/ICC
│   │   ├── png.ts              # Bộ xóa chunk lossless PNG + kiểm tra CRC
│   │   ├── webp.ts             # Bộ xóa chunk lossless WebP + cập nhật VP8X/RIFF
│   │   ├── heic.ts             # Giải mã HEIC/HEIF qua libheif-js WASM cục bộ
│   │   ├── orientation.ts      # Xử lý Orientation ≠ 1 + canvas fallback có cảnh báo
│   │   ├── redact.ts           # (GĐ 2) Phủ đen / pixelate khối lớn + thứ tự che→strip→verify
│   │   ├── detect.ts           # (GĐ 2) QR/Barcode + OCR tesseract cục bộ + regex PII VN
│   │   └── pdf.ts              # (GĐ 2) Xóa metadata PDF qua pdf-lib + cảnh báo giới hạn
│   ├── workers/
│   │   ├── clean.worker.ts     # Web Worker xử lý đọc/xóa/xác minh ảnh 20MB+
│   │   └── batch.ts            # Quản lý hàng đợi, ZIP fflate, theo dõi & revoke ObjectURL
│   └── ui/
│       ├── App.tsx
│       ├── components/         # DropZone, ExposureTable, CompareView, RedactEditor, ...
│       ├── pages/              # CleanerPage, ThreatModelPage (GĐ 3), SelfVerifyPage (GĐ 3)
│       └── styles/             # CSS tokens, dark/light theme, responsive & focus styles
├── scripts/
│   ├── floor-guard.mjs         # Chặn suppression comments, stubs, external URLs, storage API
│   └── verify-exiftool.mjs     # Sinh ảnh mẫu + chạy làm sạch + xác minh bằng exiftool độc lập
├── tests/
│   ├── fixtures/
│   │   └── generate-fixtures.ts # Sinh ảnh mẫu nhân tạo (JPEG có GPS/Thumb/XMP/Orientation=6, PNG, WebP)
│   ├── unit/                   # Vitest unit tests cho từng format & luồng bảo mật
│   └── e2e/                    # Playwright network audit, luồng chính, hiệu năng & axe-core a11y
├── spec/
│   └── capability-map.md
├── SPEC.md
├── CONSTRAINTS.md
├── AGENTS.md
├── README.md
├── SECURITY.md
└── LICENSE                     # MIT
```

---

## 5. Phong cách mã nguồn (Code Style)

- TypeScript `strict: true`, cấm `any`, cấm `@ts-ignore` / `eslint-disable`.
- Các hàm trong `src/core/**` phải là hàm thuần (pure/deterministic với input buffer), trả về kiểu `Result` phân biệt rõ thành công/lỗi thay vì nuốt exception.
- Ví dụ chuẩn phong cách:

```typescript
export type CleanErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPT_HEADER'
  | 'FILE_TOO_LARGE'
  | 'PIXEL_DIMENSIONS_EXCEEDED'
  | 'ENCRYPTED_PDF';

export interface StripReport {
  readonly removedMarkers: readonly string[];
  readonly keptIccProfile: boolean;
  readonly reencoded: boolean;
  readonly reencodeReason: 'none' | 'orientation-bake' | 'heic-convert' | 'redaction' | 'canvas-fallback';
}

export type CleanOutcome =
  | { ok: true; data: Uint8Array; outputMime: string; randomName: string; report: StripReport }
  | { ok: false; code: CleanErrorCode; detail: string };

export function createRandomFilename(extension: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const safeExt = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return `cleanshot-${hex}.${safeExt}`;
}
```

---

## 6. Chiến lược kiểm thử (Testing Strategy)

1. **Bộ ảnh mẫu tự sinh (`tests/fixtures/generate-fixtures.ts`) — tuyệt đối không dùng ảnh người thật:**
   - **JPEG mẫu đầy đủ:** chứa GPS (tọa độ giả định), `Make`, `Model`, `SerialNumber`, `DateTimeOriginal`, `Software`, `Artist`, `XMP`, `IPTC`, `COM`, **EXIF thumbnail nhúng** (vẽ hình khác biệt để kiểm chứng dễ dàng), `ICC_PROFILE`, và `Orientation = 6`.
   - **PNG mẫu:** chứa `eXIf`, `tEXt`, `iTXt`, `zTXt`, `tIME`.
   - **WebP mẫu:** chứa `VP8X` + `EXIF` + `XMP `.
   - **File lỗi mẫu:** file cắt cụt header, giả mạo đuôi `.jpg`, file rỗng.
2. **Unit & Integration Tests (Vitest):**
   - Kiểm tra tách & xóa metadata từng định dạng JPEG/PNG/WebP/HEIC.
   - Kiểm chứng **lossless** cho JPEG `Orientation = 1`: phần dữ liệu ảnh nén (`SOS` trở đi) khớp từng byte với ảnh gốc.
   - Kiểm chứng **Orientation = 6**: ảnh đầu ra có `Orientation` không còn tồn tại trong EXIF và kích thước pixel đã được xoay đúng chiều (`width` ↔ `height` hoán đổi).
   - Kiểm chứng **Che vùng → Xóa metadata**: sau khi che một vùng trên JPEG có thumbnail nhúng, ảnh đầu ra có pixel vùng che bị phủ đen, **không còn thumbnail nhúng**, và `exifr.thumbnail()` trả về `undefined`.
   - Kiểm chứng tên file sinh từ `createRandomFilename` không chứa bất kỳ chuỗi nào từ tên file gốc và đủ entropy (24 ký tự hex).
3. **Kiểm chứng độc lập (`scripts/verify-exiftool.mjs`):**
   - Chạy bộ làm sạch lên ảnh mẫu rồi đưa file đầu ra qua `exiftool` (`exiftool-vendored` hoặc binary hệ thống) để xác nhận 0 trường GPS, 0 trường thiết bị/serial/tác giả/phần mềm/XMP/thumbnail.
4. **Kiểm thử trình duyệt thật (Playwright + axe-core):**
   - Chạy luồng chính trên `vite preview`, chặn và ghi log **mọi** request mạng qua `page.on('request')`: xác nhận **0 request ra ngoài**, **0 request chứa dữ liệu ảnh**, **0 console error/pageerror**.
   - Kiểm tra 0 vi phạm `critical`/`serious` từ `@axe-core/playwright`.
   - Kiểm tra độ phản hồi giao diện khi xử lý ảnh lớn 20MB+ trong Web Worker.
   - Chụp ảnh màn hình giao diện + bằng chứng tab Network làm tài liệu nghiệm thu.

---

## 7. Biên giới hành động (Boundaries)

- **Luôn làm (Always):**
  - Xử lý mọi ảnh hoàn toàn trong RAM trình duyệt; thu hồi `ObjectURL` và đóng `ImageBitmap` ngay sau khi dùng.
  - Chạy bước tái xác minh (`verify.ts`) trên mọi file đầu ra trước khi cho phép tải xuống.
  - Chạy `npm run check:task` trước khi kết thúc mỗi đầu việc và báo cáo trung thực cuối mỗi giai đoạn (đã làm gì, chưa làm gì, rủi ro còn lại, chỗ chưa chắc chắn).
- **Hỏi trước (Ask First):**
  - Thay đổi directive CSP (đặc biệt nếu chuyển `connect-src 'none'` sang `'self'` ở Giai đoạn 2).
  - Thêm dependency runtime mới ngoài bảng ở Mục 2.1.
  - Thay đổi ranh giới module trong `spec/capability-map.md` hoặc thêm ngoại lệ vào `CONSTRAINTS.md`.
- **Không bao giờ làm (Never):**
  - Nhúng link CDN, Google Fonts, bản đồ bên thứ ba, analytics, hay telemetry.
  - Lưu ảnh/metadata của người dùng vào `localStorage`, `IndexedDB`, hoặc Cache Storage.
  - Dùng làm mờ (blur) làm phương thức che mặc định.
  - Nới lỏng ngưỡng trong `CONSTRAINTS.md` hoặc dùng `@ts-ignore`/`eslint-disable`/`.skip` để làm xanh test.

---

## 8. Tiêu chí hoàn thành (Success Criteria)

### Cổng Giai đoạn 1
- [ ] Unit tests JPEG/PNG/WebP/HEIC, Orientation ≠ 1, lossless check, random filename pass 100%; coverage `src/core/**` ≥ 80%.
- [ ] `scripts/verify-exiftool.mjs` xác nhận ảnh đầu ra sạch 100% các trường nhạy cảm và không còn thumbnail nhúng.
- [ ] Giao diện đầy đủ: kéo thả nhiều file, bảng "Ảnh của bạn đang để lộ gì" (Cao/Trung bình/Thấp), so sánh Trước/Sau, tải đơn & tải ZIP, dark mode, responsive mobile, error states rõ ràng.
- [ ] Playwright trên trình duyệt thật: 0 request mạng ngoài trang tĩnh, 0 request mang byte ảnh, 0 lỗi console, 0 vi phạm WCAG AA critical/serious, xử lý ảnh 20MB+ không đơ UI.

### Cổng Giai đoạn 2
- [ ] Test chứng minh thứ tự **Che pixel → Xóa metadata + xóa thumbnail nhúng → Tái xác minh** (đầu ra không còn thumbnail chứa ảnh gốc chưa che).
- [ ] Gợi ý tự động QR/mã vạch + OCR `vie+eng` chạy 100% cục bộ không có request ra ngoài, bắt buộc người dùng xác nhận mới che.
- [ ] Làm sạch metadata PDF hoạt động đúng với Info/XMP và hiển thị trung thực giới hạn với ảnh nhúng/PDF mã hóa.

### Cổng Giai đoạn 3 & Hoàn thiện dự án
- [ ] Hoàn thiện trang "Mô hình mối đe dọa" và trang "Tự kiểm chứng" (hiển thị CSP thực tế).
- [ ] PWA chạy offline hoàn chỉnh (đã test bật chế độ Offline trong Playwright vẫn sạch ảnh và không lỗi), không cache dữ liệu người dùng.
- [ ] Hoàn thiện `README.md`, `SECURITY.md`, `LICENSE` (MIT), kèm ảnh chụp màn hình và bằng chứng kiểm tra Network.

---

## 9. Ngoài phạm vi V1 (Out of Scope — Deferred to V2+)

- Xóa metadata video (`MP4`, `MOV`, `WebM`) — kích thước quá lớn và cần muxer/demuxer phức tạp (`ffmpeg.wasm` ~30MB+).
- Giải mã & xóa metadata ảnh RAW máy ảnh chuyên nghiệp (`CR2`, `NEF`, `ARW`, `DNG`).
- Tái nén/bóc tách từng ảnh JPEG XObject nằm sâu bên trong luồng PDF stream để xóa EXIF bên trong PDF.
- Nhận diện và làm mờ/che khuôn mặt, biển hiệu nền, phản chiếu cửa sổ bằng mô hình AI thị giác máy tính.

---

## 10. Quyết định đã xác nhận (Confirmed Decisions)

Người dùng đã xác nhận **toàn bộ 5 lựa chọn mặc định**:
1. **UI Framework:** Dùng **Preact (~4 kB)** + TypeScript strict + CSS Custom Properties.
2. **Chiến lược CSP `connect-src`:** Giai đoạn 1 giữ `connect-src 'none'` tuyệt đối (`libheif-js` dùng `wasm-bundle` nhúng sẵn + `'wasm-unsafe-eval'`); Giai đoạn 2 chuyển sang `connect-src 'self'` cho tài nguyên OCR cục bộ (vẫn chặn 100% domain bên ngoài).
3. **Fallback mã vạch (Giai đoạn 2):** `BarcodeDetector` (khi hỗ trợ) + `jsqr` cục bộ.
4. **Công cụ `exiftool` kiểm chứng độc lập:** Cài `exiftool-vendored` trong `devDependencies` để kiểm chứng tái lập tự động.
5. **4 ngưỡng hiệu chuẩn trong `CONSTRAINTS.md`:** Giữ nguyên các mặc định đề xuất (5 trục chất lượng, block khi fail, ngưỡng cố định cho bảo mật/a11y/core coverage + ratchet cho tổng coverage & bundle size, thời gian tối đa `check:task` ≤ 90s).
