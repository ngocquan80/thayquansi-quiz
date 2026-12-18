// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Drafting Paper & Blueprint Ink login / fail-closed pages for the teacher access gate.

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const GATE_INLINE_CSS = `
:root {
  --paper: #faf8f4;
  --paper-alt: #f3efe6;
  --surface: #ffffff;
  --ink: #1e3a5f;
  --ink-dark: #132742;
  --accent: #a63d2f;
  --accent-dark: #852e23;
  --text: #1c2630;
  --muted: #4b5968;
  --line: #d9d1c3;
  --input-border: #6e6659;
  --ok-bg: #e7f5ed;
  --ok-fg: #0f4c2f;
  --ok-line: #166b43;
  --err-bg: #fdecec;
  --err-fg: #7a181d;
  --err-line: #b8292f;
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
  font-size: 16px;
  line-height: 1.55;
  color: var(--text);
  background-color: var(--paper);
  background-image:
    linear-gradient(to right, rgba(30, 58, 95, 0.04) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(30, 58, 95, 0.04) 1px, transparent 1px);
  background-size: 28px 28px;
}
a { color: var(--ink); text-underline-offset: 3px; }
a:focus-visible, button:focus-visible, input:focus-visible {
  outline: 3px solid var(--ink);
  outline-offset: 2px;
}
.gate-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 24px 16px;
}
.gate-grid {
  width: 100%;
  max-width: 920px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  gap: 20px;
  align-items: start;
}
.gate-single {
  width: 100%;
  max-width: 540px;
  margin: 0 auto;
}
.gate-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 26px 24px;
  box-shadow: 0 4px 18px rgba(24, 39, 64, 0.06);
}
.gate-card-student {
  background: #fffdf9;
  border-top: 4px solid var(--accent);
}
.gate-card-teacher {
  border-top: 4px solid var(--ink);
}
.brand-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}
.brand-row img {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
}
.eyebrow {
  margin: 0 0 8px;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink);
}
.eyebrow-flush {
  margin: 0;
}
.eyebrow-accent {
  color: var(--accent);
}
h1, h2 {
  font-family: Georgia, 'Times New Roman', serif;
  color: var(--ink);
  margin: 0 0 10px;
  line-height: 1.25;
}
h1 { font-size: clamp(1.38rem, 2.5vw, 1.72rem); }
h2 { font-size: clamp(1.18rem, 2vw, 1.38rem); }
.gate-lead {
  margin: 0 0 18px;
  color: var(--muted);
  font-size: 0.95rem;
}
.gate-alert {
  margin: 0 0 16px;
  padding: 12px 14px;
  border-radius: 10px;
  font-size: 0.93rem;
  font-weight: 600;
}
.gate-alert-error {
  background: var(--err-bg);
  color: var(--err-fg);
  border: 1.5px solid var(--err-line);
}
.gate-alert-ok {
  background: var(--ok-bg);
  color: var(--ok-fg);
  border: 1.5px solid var(--ok-line);
}
.gate-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
label {
  font-weight: 700;
  font-size: 0.93rem;
  color: var(--text);
}
input[type="password"], input[type="text"] {
  width: 100%;
  min-height: 48px;
  padding: 10px 14px;
  border: 1.5px solid var(--input-border);
  border-radius: 10px;
  background: #ffffff;
  color: var(--text);
  font-family: inherit;
  font-size: 1rem;
}
.pin-input {
  font-size: 1.3rem;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 48px;
  padding: 11px 16px;
  border: 0;
  border-radius: 10px;
  font-family: inherit;
  font-size: 1rem;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
}
.btn-primary {
  background: var(--ink);
  color: #ffffff;
}
.btn-primary:hover { background: var(--ink-dark); }
.btn-accent {
  background: var(--accent);
  color: #ffffff;
}
.btn-accent:hover { background: var(--accent-dark); }
.gate-link-row {
  margin-top: 12px;
  font-size: 0.9rem;
  color: var(--muted);
}
.gate-foot {
  width: 100%;
  max-width: 920px;
  margin: 18px auto 0;
  text-align: center;
  font-size: 0.86rem;
  color: var(--muted);
}
.gate-foot-narrow {
  max-width: 540px;
  text-align: left;
}
code {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 0.9em;
  background: var(--paper-alt);
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--line);
}
@media (max-width: 780px) {
  .gate-grid {
    grid-template-columns: 1fr;
  }
  .gate-card {
    padding: 20px 16px;
  }
}
`.trim();

export function renderLoginPageHtml(opts: {
  nextPath: string;
  errorMessage?: string;
  loggedOut?: boolean;
}): string {
  const safeNext = escapeHtml(opts.nextPath);
  const noticeBlock = opts.errorMessage
    ? `<p class="gate-alert gate-alert-error" role="alert">${escapeHtml(opts.errorMessage)}</p>`
    : opts.loggedOut
      ? `<p class="gate-alert gate-alert-ok" role="status">Đã khóa và đăng xuất an toàn khỏi khu vực Giáo viên.</p>`
      : '';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="color-scheme" content="light">
  <title>Đăng nhập Giáo viên · Trắc nghiệm lớp học 0đ</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <style>${GATE_INLINE_CSS}</style>
</head>
<body>
  <main class="gate-shell">
    <div class="gate-grid">
      <section class="gate-card gate-card-teacher" aria-labelledby="gate-title">
        <div class="brand-row">
          <img src="/favicon.svg" alt="" width="30" height="30" aria-hidden="true">
          <p class="eyebrow eyebrow-flush">Giai đoạn thử nghiệm · Chưa công khai</p>
        </div>
        <h1 id="gate-title">Khu vực Giáo viên · Trắc nghiệm 0đ</h1>
        <p class="gate-lead">
          Trang quản lý, soạn đề và mở phòng Live tại <strong>quiz.thayquansi.id.vn</strong> đang tạm đặt mật khẩu trong thời gian tối ưu.
          Nhập mật khẩu giáo viên để mở khóa (ghi nhớ <strong>14 ngày</strong> trên trình duyệt này).
        </p>
        ${noticeBlock}
        <form class="gate-form" method="POST" action="/auth/login">
          <input type="hidden" name="next" value="${safeNext}">
          <div class="field-group">
            <label for="quiz-gate-password">Mật khẩu giáo viên</label>
            <input
              id="quiz-gate-password"
              name="password"
              type="password"
              required
              autocomplete="current-password"
              placeholder="Nhập mật khẩu truy cập..."
              autofocus
            >
          </div>
          <button class="btn btn-primary" type="submit">Mở khóa khu vực Giáo viên</button>
        </form>
      </section>

      <section class="gate-card gate-card-student" aria-labelledby="student-pin-title">
        <p class="eyebrow eyebrow-accent">Dành cho Học sinh · Không cần mật khẩu</p>
        <h2 id="student-pin-title">Vào phòng chơi bằng mã PIN</h2>
        <p class="gate-lead">
          Em đã có mã PIN 6 chữ số do thầy/cô chiếu trên bảng? Nhập mã PIN bên dưới (hoặc quét mã QR) để vào thẳng phòng chơi.
        </p>
        <form class="gate-form" method="GET" action="/vao">
          <div class="field-group">
            <label for="student-pin-input">Mã PIN phòng (6 chữ số)</label>
            <input
              id="student-pin-input"
              class="pin-input"
              name="pin"
              type="text"
              inputmode="numeric"
              pattern="[0-9]{6}"
              maxlength="6"
              autocomplete="one-time-code"
              placeholder="123456"
            >
          </div>
          <button class="btn btn-accent" type="submit">Vào phòng ngay →</button>
        </form>
        <p class="gate-link-row">
          Hoặc mở trực tiếp trang nhập mã: <a href="/vao"><strong>quiz.thayquansi.id.vn/vao</strong></a>
        </p>
      </section>
    </div>

    <p class="gate-foot">
      Trang này chặn công cụ tìm kiếm (<code>noindex</code>) và không lưu dữ liệu cá nhân. Xem học liệu công khai tại
      <a href="https://thayquansi.id.vn/" rel="noopener noreferrer">thayquansi.id.vn</a>.
    </p>
  </main>
</body>
</html>
`;
}

export function renderGateUnavailableHtml(): string {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="color-scheme" content="light">
  <title>Chưa cấu hình mật khẩu · Trắc nghiệm lớp học 0đ</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <style>${GATE_INLINE_CSS}</style>
</head>
<body>
  <main class="gate-shell">
    <section class="gate-single gate-card gate-card-teacher" aria-labelledby="err-title">
      <p class="eyebrow">Cơ chế khóa an toàn (Fail-Closed)</p>
      <h1 id="err-title">Khu vực Giáo viên chưa cấu hình mật khẩu</h1>
      <p class="gate-lead">
        Chế độ khóa tạm thời (<code>ACCESS_GATE</code>) đang bật nhưng Worker còn thiếu biến bí mật
        <code>QUIZ_GATE_PASSWORD</code> (tối thiểu 4 ký tự) hoặc <code>QUIZ_SESSION_SECRET</code> (tối thiểu 32 ký tự).
      </p>
      <p class="gate-foot gate-foot-narrow">
        Vui lòng nạp đủ 2 Secret trên Cloudflare Workers Dashboard rồi triển khai lại, hoặc đổi biến
        <code>ACCESS_GATE</code> thành <code>off</code> khi sẵn sàng công khai.
      </p>
    </section>
  </main>
</body>
</html>
`;
}
