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
- Loại bỏ hoàn toàn đăng ký tài khoản, email, cookie theo dõi và cơ sở dữ liệu lưu trữ vĩnh viễn; mọi phòng Live tự hủy sạch dữ liệu (`deleteAlarm()` + `deleteAll()`) ngay khi giáo viên đóng phòng hoặc sau `2 giờ` không hoạt động (tối đa `4 giờ` từ lúc mở).
- Bổ sung chế độ **Chiếu lớp chia đội ngoại tuyến**, **Tự luyện cá nhân**, **Xuất tệp HTML tự luyện đơn tệp**, **Dán văn bản nhanh** (`Câu 1: ... A. ... *B. ...`), **Nhập/xuất mẫu Excel (`.xlsx`)** có chống formula injection, **tự nén ảnh WebP** trên trình duyệt (chặn SVG), và **KaTeX ngoại tuyến** (`trust: false`).
- Khóa **100% tiếng Việt** với giao diện 2 sắc thái: *Drafting Paper & Blueprint Ink* cho trang quản trị/soạn đề và 4 ô đáp án màu tương phản cao + hình khối (`▲ ◆ ● ■`, WCAG AA) cho màn hình chiếu máy chiếu & điện thoại học sinh.
- Thêm bảo vệ chống spam phòng miễn phí: giới hạn `60` HS/phòng, nút **Khóa phòng**, **Đuổi người lạ**, lọc tên thô tục, rate-limit theo IP và **Cloudflare Turnstile (`0đ`)** chỉ áp dụng khi giáo viên tạo phòng Live.

## Nhật ký hoàn thiện sau kiểm định thực tế (`2026-12`)

- **Đợt 1 (P0 — ổn định Live 60 HS, media, tự xóa, NAT & Turnstile):**
  - Tách ảnh câu hỏi ra khỏi luồng WebSocket sang bảng SQLite BLOB `room_question_media`, cấp phát qua `GET /api/rooms/:pin/media/:qIdx?k=<nonce>` chỉ trong pha `QUESTION`; gom ghi SQLite theo lô để giảm tải DO.
  - Đợi `wipeRoom()` hoàn tất trước khi đóng socket ở `POST /api/rooms/:pin/close`, đồng bộ thông điệp TTL `2 giờ` không hoạt động / tối đa `4 giờ`.
  - Siết kiểm tra boolean `=== true` khi nhập `.cqa`/JSON (bỏ mặc định chấm nhầm đáp án A), chặn mở phòng Live nếu bộ đề lỗi qua `validateQuizDeckForLive()` trước khi xác minh Turnstile, và tự `reset()` / dọn thẻ `<script>` lỗi của Turnstile.
  - Nới & tách ngưỡng rate-limit theo Wi-Fi NAT trường học (60 HS/IP): phân biệt mã PIN sai `404` (`60`/5 phút) với phòng thật (`600`/5 phút), `join` (`450`/5 phút), `ws` (`600`/5 phút) và `media` (`2400`/5 phút).
- **Đợt 2 (P1 — bộ phân tích đề, Excel, lọc tên, đồng bộ, PWA & soạn đề):**
  - Chuẩn hóa bộ phân tích **Dán văn bản nhanh** và **Nhập/Xuất Excel** (`parseChoiceAnswerKey`, sửa `textColor` trên `write-excel-file@4.1.8`, bỏ nhánh dòng trống chết).
  - Tinh chỉnh bộ lọc tên tiếng Việt giảm chặn nhầm tên thật/lớp (`Nguyễn Du`, `10A1 - VL`, `Con đi học`) trong khi vẫn chặn từ thô tục có dấu và cụm ghép.
  - Lọc sạch câu trả lời của học sinh đã bị đuổi khỏi thống kê câu hỏi, chống auto-reveal sớm, tránh lặp âm thanh, dò `1006` an toàn với captive portal.
  - Bổ sung Service Worker tĩnh (`dist/sw.js`) kèm biểu tượng PWA `192×192` & `512×512`; nâng cấp tệp `.html` tự luyện đơn tệp hỗ trợ công thức MathML dựng sẵn (`<template>` + `cloneNode`, không `innerHTML`); lưu nháp soạn đề & trạng thái ngoại tuyến bằng `sessionStorage` kèm cảnh báo chưa lưu.
- **Đợt 3 (P2 — di động, WCAG 2.2 AA & hướng dẫn Cloudflare WAF):**
  - Thu gọn thanh điều hướng trên màn hình hẹp (`<= 520px`, `<= 400px`) tránh tràn nút **Nhập PIN**; tăng tương phản viền ô nhập (`#8b8170`, `>= 3,0:1` trên mọi nền), bổ sung `skip-link` viền kép, `<main id="main-content">` ở đủ mọi màn hình, bẫy focus + `Escape` + `AbortController` cho hộp thoại mở phòng Live, WAI-ARIA Tabs cho trình soạn đề, biểu tượng SVG cho nút vectơ, xác nhận khi đuổi HS, phím tắt trình chiếu an toàn (`Space`, `→`/`←`) và mục tiêu chạm `>= 44×44px`.
  - Bổ sung [docs/CLOUDFLARE-WAF-GUIDE.md](docs/CLOUDFLARE-WAF-GUIDE.md) tương thích biểu thức Rate Limiting theo từng gói Cloudflare (Free/Pro/Business/Enterprise) và xử lý thân thiện phản hồi `429` / `403 cf-mitigated` ở `src/client/lib/api.ts`.
- **Cổng mật khẩu tạm thời cho khu vực Giáo viên (`ACCESS_GATE`):**
  - Bổ sung cổng mật khẩu fail-closed ngay trong Worker (`src/worker/gate.ts`, `src/worker/login-page.ts`) sử dụng 2 Secret riêng (`QUIZ_GATE_PASSWORD`, `QUIZ_SESSION_SECRET`), phiên cookie `__Host-qz_session` `14 ngày`, chống timing-attack (SHA-256 + XOR), chống CSRF (`Origin`/`Referer`/`Sec-Fetch-Site`) và giới hạn `8 lần sai / 10 phút`.
  - Khóa toàn bộ khu vực giáo viên (`/`, `/index.html`, `/soan`, `/offline`, `/phong/:pin`, `POST /api/rooms`, `POST /api/rooms/:pin/close`) kèm nút **Khóa / Đăng xuất**, nhưng giữ nguyên luồng học sinh vào phòng bằng mã PIN 6 số (`/vao`, `/join`, `GET /api/rooms/:pin`, `POST /api/rooms/:pin/join`, `/ws/:pin`) không cần mật khẩu. Khi sẵn sàng công khai, chỉ cần đổi biến `ACCESS_GATE` thành `off`.
- **Đồng bộ toàn diện Drafting Paper & Blueprint Ink (Sửa nhẹ v3 — `2026-12-30`):**
  - Đồng bộ ảnh biểu tượng SVG (`public/favicon.svg`) và biểu tượng PWA (`public/icon-192.png`, `public/icon-512.png`) sang hệ màu Drafting Paper & Blueprint Ink v3 (`#124E96`, `#FAF8F4`, `#85CED1`, `#E8DCC6`, `#B9CFE9`, `0%` màu đỏ UI).
  - Đồng bộ bảng màu 6 ô đáp án câu hỏi (`src/shared/palette.ts`), giao diện câu hỏi Live/Mobile/Offline (`src/client/styles.css`), bộ xuất HTML tự luyện ngoại tuyến (`src/client/lib/offline-html.ts`) và trang cổng Giáo viên (`src/worker/login-page.ts`) sang đúng hệ màu v3 (Blueprint Ink `#124E96`, Aqua đậm `#0D5F66`, Đồng ấm `#6E5423`, Mực bảng vẽ `#343D4B`, `>= 7.11:1` WCAG AAA, `0%` đỏ UI, `0` Georgia, bo góc `6px`/`10px`, `Lora 700` cho `h1`/`h2` và `Be Vietnam Pro 1rem/400` cho phần còn lại).
- **Khắc phục cổng kiểm chứng trực quan & hiệu năng (Gate 1–4 — `2026-12-30`):**
  - Tự host 6 tệp WOFF2 (`public/fonts/*.woff2`) và mở `font-src 'self'` trong CSP của cổng `/login` (`src/worker/gate.ts`, `src/worker/login-page.ts`), đồng thời nhúng base64 WOFF2 (`src/client/lib/standalone-fonts.ts`) vào tệp `.html` tự luyện ngoại tuyến để bảo đảm đúng cặp phông `Lora 700` + `Be Vietnam Pro 400` trên mọi bề mặt.
  - Khóa `<= 4` cỡ chữ (`R12`), chuyển `100vh` sang `100dvh`, Việt hóa nhãn kiểu câu hỏi (`QUESTION_TYPE_LABELS` / `QUESTION_TYPE_SHORT_LABELS`), lược mã kỹ thuật (`IndexedDB`) trên giao diện người dùng, và tinh gọn bố cục cold-load cho màn hình desktop (`1440×900`) và 4 khung nhìn di động (`390×664`, `360×640`, `740×360`, `844×390`).
