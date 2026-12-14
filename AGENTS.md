# Agent Instructions — CleanShot

Read `CONSTRAINTS.md` before writing code. Do not weaken it to make a change pass.

## Source of Truth
1. `SPEC.md` — Yêu cầu sản phẩm, quyết định kiến trúc, tiêu chí hoàn thành theo giai đoạn và danh sách câu hỏi mở.
2. `spec/capability-map.md` — Phân rã 7 module, hợp đồng giao diện và thứ tự xây dựng.
3. `CONSTRAINTS.md` — Các quy tắc bảo mật, chất lượng và lệnh kiểm chứng bắt buộc.

## Phased Delivery Gate
- Thực hiện nghiêm ngặt theo 3 giai đoạn: **Giai đoạn 1 → Giai đoạn 2 → Giai đoạn 3**.
- Chỉ chuyển sang giai đoạn tiếp theo khi giai đoạn hiện tại đã hoàn thành toàn bộ tiêu chí hoàn thành, mọi test + kiểm chứng độc lập đều pass, và đã báo cáo trung thực: *đã làm gì, chưa làm gì, rủi ro còn lại, và các chỗ chưa chắc chắn*.
