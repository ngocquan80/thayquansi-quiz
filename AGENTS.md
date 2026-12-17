# AGENTS.md — Trò chơi Trắc nghiệm Lớp học 0đ (`thayquansi-quiz`, MPL-2.0)

## [RELEASE & NON-OVERWRITE VERSIONING CONTRACT — TIER 2]
1. **Phân 2 mức thay đổi:**
   - **Vá lỗi nhỏ (Hotfix / Patch):** sửa chính tả, điều chỉnh nhỏ CSS/a11y/bộ phân tích đề → commit trên nhánh hiện hành và chạy đủ `npm run typecheck`, `npm test`, `npm run security:check`, `npm run build`.
   - **Nâng cấp thực chất (Minor / Major Upgrade):** thay đổi giao thức WebSocket/Durable Object, thêm dạng câu hỏi mới, thay đổi schema `.cqa` hoặc kiến trúc Worker → **bắt buộc chốt annotated Git Tag bất biến** (`git tag -a "vX.Y-<moc>-YYYY-MM-DD" -m "..."`) trên commit ổn định trước khi nâng cấp, và ghi nhận thẻ mốc lịch sử Tầng 2 (ứng dụng Worker + SQLite Durable Object không sao chép dưới dạng trang tĩnh).
2. **Đại tu kiến trúc lớn:** Khi đổi kiến trúc Worker/DO không tương thích ngược cần tách môi trường song song, tạo kho/Worker mới thay vì ghi đè bản ổn định đang vận hành.
3. **Bất biến bảo mật & MPL-2.0:** Giữ nguyên cơ chế không tài khoản, tự hủy dữ liệu phòng Live (`wipeRoom()`), Turnstile tạo phòng, và ghi nhận thay đổi trong `CHANGES_THAYQUANSI.md`.
