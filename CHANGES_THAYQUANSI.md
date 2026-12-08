# Ghi nhận nguồn mở & thay đổi (`thayquansi-quiz`)

Dự án **Trò chơi Trắc nghiệm lớp học 0đ (`quiz.thayquansi.id.vn`)** được phát hành theo giấy phép **Mozilla Public License 2.0 (`MPL-2.0`)**, kế thừa định dạng tệp `.cqa`, cấu trúc kiểu dữ liệu câu hỏi (`QuizQuestionType`) và tài nguyên dịch tiếng Việt (`vi.json`) từ dự án nguồn mở **ClassQuiz** của Marlon W (Mawoka):

- **Kho nguồn:** https://github.com/mawoka-myblock/ClassQuiz
- **Commit tham chiếu đã ghim:** `bcaac450f505aa8a6dbdc06b9e28512c2de7f5aa` (`2026-12-03`)
- **Giấy phép gốc:** `MPL-2.0` (xem tệp `LICENSE` và `/LICENSE.txt`)

## Các tệp kế thừa / chuyển thể từ ClassQuiz (`MPL-2.0`)

1. `LICENSE` & `public/LICENSE.txt`: nguyên văn giấy phép `MPL-2.0` từ `ClassQuiz@bcaac450f505`.
2. `src/upstream/classquiz_vi.json` & `src/upstream/classquiz_en.json`: bản gốc tệp ngôn ngữ tiếng Việt (`378/403` khóa) và tiếng Anh (`403` khóa) từ `frontend/src/lib/i18n/locales/`.
3. `src/shared/types.ts`: chuyển thể kiểu dữ liệu `QuizQuestionType` và schema câu hỏi từ `frontend/src/lib/quiz_types.ts`.
4. `src/shared/cqa.ts`: triển khai thuần TypeScript định dạng tệp nhị phân `.cqa` (dấu ngăn cách `0xC7C7C700`, `0xC6C6C600`, `0xC5C500`, giới hạn giải nén `2 MiB` chống gzip-bomb) theo `classquiz/routers/cqa-file-format.md` và `classquiz/routers/eximport.py`.

## Tóm tắt tái kiến trúc cho giáo viên Việt Nam (`0đ`, không giữ dữ liệu)

- Thay thế hạ tầng 7 dịch vụ Docker gốc (`SvelteKit SSR`, `FastAPI`, `PostgreSQL`, `Redis`, `Meilisearch`, `arq`, `Caddy`) bằng **1 Cloudflare Worker + Static Assets + SQLite Durable Object (`QuizRoomDO`)** chạy trên gói **Workers Free (`0đ`)**.
- Loại bỏ hoàn toàn đăng ký tài khoản, email, cookie theo dõi và cơ sở dữ liệu lưu trữ vĩnh viễn; mọi phòng Live tự hủy sạch dữ liệu (`deleteAlarm()` + `deleteAll()`) ngay khi giáo viên đóng phòng hoặc sau tối đa `2 giờ` không hoạt động.
- Bổ sung chế độ **Chiếu lớp chia đội ngoại tuyến**, **Tự luyện cá nhân**, **Xuất tệp HTML tự luyện đơn tệp**, **Dán văn bản nhanh** (`Câu 1: ... A. ... *B. ...`), **Nhập/xuất mẫu Excel (`.xlsx`)** có chống formula injection, **tự nén ảnh WebP** trên trình duyệt (chặn SVG), và **KaTeX ngoại tuyến** (`trust: false`).
- Khóa **100% tiếng Việt** với giao diện 2 sắc thái: *Drafting Paper & Blueprint Ink* cho trang quản trị/soạn đề và 4 ô đáp án màu tương phản cao + hình khối (`▲ ◆ ● ■`, WCAG AA) cho màn hình chiếu máy chiếu & điện thoại học sinh.
- Thêm bảo vệ chống spam phòng miễn phí: giới hạn `60` HS/phòng, nút **Khóa phòng**, **Đuổi người lạ**, lọc tên thô tục, rate-limit theo IP và **Cloudflare Turnstile (`0đ`)** chỉ áp dụng khi giáo viên tạo phòng Live.
