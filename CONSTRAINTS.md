# Constraints — CleanShot

- **Trạng thái:** Approved (Phase 1 active)
- **Last reviewed:** 2026-12-14
- **Nguyên tắc:** Tài liệu này là hợp đồng chất lượng bắt buộc của dự án. Không được nới lỏng ngưỡng, xóa kiểm tra, hay thêm ngoại lệ chỉ để làm cho một thay đổi pass.

---

## Floor (Luôn thực thi, chặn mọi chỉnh sửa / tác vụ)

Vi phạm bất kỳ quy tắc nào dưới đây sẽ bị `scripts/floor-guard.mjs` hoặc trình biên dịch chặn ngay:

- **Không thêm comment dập lỗi:** Cấm `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `biome-ignore`, `istanbul ignore`, `v8 ignore`, `nosemgrep`.
- **Không để lại stub chưa hoàn thiện:** Cấm `throw new Error("Not implemented")`, khối `catch {}` rỗng nuốt lỗi, hoặc `TODO`/`FIXME` trong code bàn giao.
- **Không bỏ qua hoặc xóa test:** Cấm `.skip`, `.only` hoặc xóa test đang có nếu không có lý do chính đáng được phê duyệt.
- **Không chứa bí mật (secrets) trong mã nguồn.**
- **Zero External URLs (Cấm kết nối ngoài):** Không được xuất hiện bất kỳ URL `http://` hoặc `https://` nào tới CDN, Google Fonts, analytics, map tiles, hay `fetch()`/`XMLHttpRequest`/`WebSocket` ra ngoài trong `index.html`, `src/**`, `public/**` (ngoại trừ text giải thích thuần túy trong tài liệu nếu có, không nằm trong thuộc tính URL/src/href/fetch).
- **Không lưu trữ dữ liệu ảnh người dùng:** Cấm gọi `localStorage`, `sessionStorage`, `indexedDB`, hoặc `caches.open` để ghi dữ liệu ảnh/file người dùng trong `src/**`.
- **Không tự hạ chuẩn:** Cấm sửa giảm ngưỡng trong `CONSTRAINTS.md` trong cùng commit với tính năng đang fail.

---

## Enforced with Numbers (Các cổng kiểm tra có định lượng)

| Dimension | Rule & Rationale | Checked by | Runs at | Check Type |
|---|---|---|---|---|
| **Types** | 0 lỗi TypeScript (`strict: true`) — ngăn lỗi biên nhị phân và null-safety khi xử lý buffer ảnh. | `npx tsc --noEmit` | Every edit / task | Project |
| **Lint** | 0 lỗi ESLint — đảm bảo mã sạch, nhất quán, không biến thừa/logic chết. | `npx eslint .` | Every edit / task | Project |
| **Floor & Privacy Static Guard** | 0 vi phạm Floor (suppression comments, stub, external URLs, storage API cho ảnh). | `node scripts/floor-guard.mjs` | Every edit / task | Project |
| **Unit & Integration Tests** | 100% test pass; độ phủ dòng lệnh thay đổi và toàn bộ `src/core/**` ≥ **80%** (đủ cao để buộc test mọi nhánh parser nhị phân JPEG/PNG/WebP/HEIC). | `npx vitest run --coverage` | Task end | Suite |
| **Independent Metadata Strip** | 0 trường nhạy cảm còn sót (`GPS*`, `Make`, `Model`, `SerialNumber`, `ThumbnailImage`, `XMP*`, `Creator`, `Artist`, `Software`) khi kiểm tra file đầu ra từ ảnh mẫu tự sinh bằng công cụ độc lập. | `node scripts/verify-exiftool.mjs` | Task end & Phase end | **External** |
| **Dependency Security** | 0 lỗ hổng mức `high` hoặc `critical` trong cây phụ thuộc. | `npm audit --audit-level=high` | Task end & CI | **External** |
| **Runtime Network & Console Privacy** | 0 request mạng ngoài origin, 0 request mang dữ liệu ảnh, 0 `console.error` / `pageerror` khi chạy luồng chính trên trình duyệt thật. | `npx playwright test tests/e2e/privacy-network.spec.ts` | Phase end & CI | **External** |
| **Accessibility (WCAG 2.2 AA)** | 0 lỗi mức `critical` hoặc `serious` từ axe-core (bảo đảm bàn phím, nhãn ARIA và độ tương phản). | `npx playwright test tests/e2e/a11y.spec.ts` | Phase end & CI | **External** |
| **Performance & Responsiveness** | Gói JS+CSS lõi GĐ 1 ≤ **150 kB gzip** (không tính WASM/tessdata lazy-load); xử lý ảnh JPEG 20MB+ trong Web Worker không làm treo luồng chính (long task UI < 200ms). | `node scripts/check-bundle-budget.mjs && npx playwright test tests/e2e/perf.spec.ts` | Phase end & CI | **External** |

> **Quy tắc hiệu chuẩn (Calibration Rule):** Trước khi đánh dấu bất kỳ hàng nào ở bảng trên là "đang thực thi (enforced)" ở Giai đoạn 1, bắt buộc phải chạy thử lệnh đó với **1 mẫu cố tình vi phạm** (phải báo fail) và **1 mẫu sạch** (phải báo pass) để đảm bảo kiểm tra thực sự hoạt động, không phải kiểm tra rỗng.

---

## Quyết định hiệu chuẩn (4 Câu hỏi Constraint-Driven kèm mặc định đề xuất)

1. **Các trục chất lượng ngoài Floor:**
   - *Đề xuất mặc định:* Bật đủ **5 trục** — Test coverage (`src/core/**` ≥ 80%), Security/Privacy (Network audit + `exiftool` + `npm audit`), Performance (bundle budget + worker non-blocking), Accessibility (axe-core AA), Architecture/Floor (Zero external URL & zero storage).
2. **Mức phản ứng khi cổng kiểm tra fail giữa chừng:**
   - *Đề xuất mặc định:* **Block (chặn)** ngay với Floor, Types, Lint, và Security/Privacy tests. Tại thời điểm kết thúc mỗi giai đoạn, **tất cả** mọi cổng đều ở chế độ Block.
3. **Chọn ngưỡng cố định hay Ratchet (đo rồi khóa không cho tụt):**
   - *Đề xuất mặc định:* **Ngưỡng cố định** cho bảo mật (0 leak, 0 tag nhạy cảm, 0 vuln high+), khả năng tiếp cận (0 critical/serious), và `src/core/**` coverage (≥ 80%). Áp dụng **Ratchet** cho tỷ lệ coverage toàn dự án và kích thước bundle sau khi đo mốc Giai đoạn 1.
4. **Thời gian tối đa chấp nhận cho kiểm tra trước khi bàn giao lại:**
   - *Đề xuất mặc định:* `check:fast` (Types + Lint + Floor) **≤ 5 giây**; `check:task` (thêm Vitest + `verify-exiftool`) **≤ 90 giây**; bộ Playwright E2E/a11y/network đầy đủ chạy khi chốt từng giai đoạn.

---

## Measured, Not Yet Enforced (Ratchets)

Các chỉ số sẽ được đo tự động và ghi giá trị gốc ngay khi kết thúc Giai đoạn 1, sau đó chỉ được phép cải thiện (không được xấu đi quá dung sai 0.5%):

| Metric | Baseline / Cap | Direction |
|---|---|---|
| Project-wide line coverage | 84.77% (`src/core/**`: 86.11%) | must not fall |
| Main core bundle size (gzipped, excl. lazy chunks) | 90.90 kB (budget: **150.00 kB**, xem [ADR-001](docs/adr/ADR-001-allowlist-bundle-ratchet.md)) | must not grow / fail > 150 kB |
| Lazy OCR (`vie+eng` + core + wasm + worker) | 5,720 kB (cap: **7,168.00 kB** / 7 MB gzip) | fail > 7 MB |
| Lazy PDF (`pdf-lazy`) | 363 kB (cap: **400.00 kB** gzip) | fail > 400 kB |
| Lazy QR (`jsqr-lazy`) | 46.35 kB (cap: **60.00 kB** gzip) | fail > 60 kB |
| Lazy HEIC (`heic-wasm`, per-context runtime load) | 701.17 kB (cap: **800.00 kB** gzip; lưu ý build Vite tách riêng graph Worker + fallback = 1,402 kB tổng trên đĩa) | fail > 800 kB/context |
| Lazy Offline Map (`offline-map-lazy`, Natural Earth + SVG renderer) | 143.86 kB (cap: **400.00 kB** gzip) | fail > 400 kB |

---

## Exceptions

Mọi ngoại lệ đều phải có **ID, Lý do, Người phê duyệt (Owner), và Ngày hết hạn (tối đa 90 ngày)**.

| ID | Rule | Path | Reason | Owner | Expires |
|---|---|---|---|---|---|
| EXC-001 | Zero `caches.open` in `src/` | `src/sw.ts` | PWA offline Service Worker chỉ được phép dùng Cache Storage cho tài sản tĩnh của bản build (`/` và `/assets/*.js,css`), cấm tuyệt đối lưu ảnh người dùng hoặc `blob:` (xem [ADR-002](docs/adr/ADR-002-pwa-offline-static-cache.md)) | Maintainer | 2027-03-14 |
| EXC-002 | Zero external URLs in `src/` | `src/core/geo-map.ts` | Chỉ cho phép tạo chuỗi liên kết `https://www.openstreetmap.org/` để người dùng tự bấm mở tab mới (`rel="noopener noreferrer"`) sau cảnh báo rõ ràng; cấm `fetch()`, `iframe`, script hay tile server | Maintainer | 2027-03-14 |
