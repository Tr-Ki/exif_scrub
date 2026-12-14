# ADR-001: Cập nhật mốc Ratchet dung lượng Core Bundle (83.86 kB → 90.90 kB gzip)

- **Trạng thái:** Accepted (được người dùng phê duyệt khi mở đầu Giai đoạn 2)
- **Ngày:** 2026-12-14

## Bối cảnh
Sau rà soát bảo mật cuối Giai đoạn 1, các bộ xóa metadata nhị phân (`jpeg.ts`, `png.ts`, `webp.ts`) và bộ tái xác minh (`verify.ts`) được nâng cấp từ cơ chế *danh sách đen (denylist)* sang **danh sách trắng thất bại đóng (fail-closed allowlist)** kèm kiểm toán viên cấu trúc độc lập trong `verify.ts` (kiểm tra cả sau `SOS`, sub-chunk `ANMF`, CRC-32 PNG, byte dư sau `EOI`/`IEND`/RIFF).

## Quyết định
Cập nhật mốc ratchet dung lượng gói lõi (core bundle gzipped, không tính các chunk WASM/tessdata lazy-load) trong `CONSTRAINTS.md` từ **83.86 kB** lên **90.90 kB**, giữ nguyên tuyệt đối trần ngân sách **150.00 kB**.

## Lý do & Đánh đổi
- **Tăng +7.04 kB gzip:** Phát sinh do bộ kiểm toán cấu trúc allowlist độc lập nằm trong `verify.ts` (chạy cả trong Web Worker và luồng chính fallback) để bảo đảm `cleanImageBuffer` không bao giờ trả về file còn sót metadata ẩn.
- **Mức an toàn:** `90.90 kB` vẫn thấp hơn **59.10 kB (~39.4%)** so với trần `150.00 kB`. Không có thư viện bên ngoài hay tài nguyên mạng nào được thêm vào.
