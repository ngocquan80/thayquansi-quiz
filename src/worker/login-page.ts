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
@font-face {
  font-family: 'Lora';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url('/fonts/lora-vietnamese-700-normal.woff2') format('woff2');
  unicode-range: U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB;
}
@font-face {
  font-family: 'Lora';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url('/fonts/lora-latin-ext-700-normal.woff2') format('woff2');
  unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
}
@font-face {
  font-family: 'Lora';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url('/fonts/lora-latin-700-normal.woff2') format('woff2');
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}
@font-face {
  font-family: 'Be Vietnam Pro';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('/fonts/be-vietnam-pro-vietnamese-400-normal.woff2') format('woff2');
  unicode-range: U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB;
}
@font-face {
  font-family: 'Be Vietnam Pro';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('/fonts/be-vietnam-pro-latin-ext-400-normal.woff2') format('woff2');
  unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
}
@font-face {
  font-family: 'Be Vietnam Pro';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('/fonts/be-vietnam-pro-latin-400-normal.woff2') format('woff2');
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}
:root {
  --paper: #faf8f4;
  --paper-alt: #f3efe7;
  --surface: #ffffff;
  --heading: #18202b;
  --text: #343d4b;
  --muted: #555f6e;
  --line: #dfdcd4;
  --input-border: #767066;
  --ink: #124e96;
  --ink-dark: #0b3970;
  --focus-ring: #1b66c9;
  --accent: #6e5423;
  --accent-dark: #523e18;
  --ok-bg: #eaf4f4;
  --ok-fg: #0d5f66;
  --ok-line: #85ced1;
  --err-bg: #f5efe3;
  --err-fg: #523e18;
  --err-line: #cfc1a3;
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  font-family: 'Be Vietnam Pro', sans-serif;
  font-size: 1rem;
  font-weight: 400;
  line-height: 1.6;
  color: var(--text);
  background-color: var(--paper);
}
strong, b { font-weight: 400; }
em { font-style: normal; }
a { color: var(--ink); text-underline-offset: 3px; }
a:focus-visible, button:focus-visible, input:focus-visible {
  outline: 3px solid var(--focus-ring);
  outline-offset: 2px;
}
.gate-shell {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 20px 16px;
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
  border-radius: 10px;
  padding: 24px;
  box-shadow: 0 2px 10px rgba(24, 32, 43, 0.055);
}
.gate-card-student {
  background: var(--surface);
  border-top: 2px solid var(--accent);
}
.gate-card-teacher {
  border-top: 2px solid var(--ink);
}
.brand-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.brand-row img {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
}
.eyebrow {
  margin: 0 0 8px;
  font-size: 1rem;
  font-weight: 400;
  color: var(--ink);
}
.eyebrow-flush {
  margin: 0;
}
.eyebrow-accent {
  color: var(--accent);
}
h1, h2 {
  font-family: 'Lora', serif;
  font-weight: 700;
  color: var(--heading);
  margin: 0 0 10px;
  line-height: 1.25;
}
h1 { font-size: clamp(1.5rem, 3vw, 2.1rem); }
h2 { font-size: 1.5rem; }
.gate-lead {
  margin: 0 0 16px;
  color: var(--muted);
  font-size: 1rem;
}
.gate-alert {
  margin: 0 0 14px;
  padding: 10px 14px;
  border-radius: 6px;
  font-size: 1rem;
  font-weight: 400;
}
.gate-alert-error {
  background: var(--err-bg);
  color: var(--err-fg);
  border: 1px solid var(--err-line);
}
.gate-alert-ok {
  background: var(--ok-bg);
  color: var(--ok-fg);
  border: 1px solid var(--ok-line);
}
.gate-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.field-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
label {
  font-weight: 400;
  font-size: 1rem;
  color: var(--text);
}
input[type="password"], input[type="text"] {
  width: 100%;
  min-height: 46px;
  padding: 8px 14px;
  border: 1.5px solid var(--input-border);
  border-radius: 6px;
  background: #ffffff;
  color: var(--text);
  font-family: inherit;
  font-size: 1rem;
}
.pin-input {
  font-size: 1.5rem;
  font-weight: 400;
  letter-spacing: 0.16em;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 46px;
  padding: 10px 16px;
  border: 0;
  border-radius: 6px;
  font-family: inherit;
  font-size: 1rem;
  font-weight: 400;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 160ms ease;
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
  margin-top: 10px;
  font-size: 1rem;
  color: var(--muted);
}
.gate-foot {
  width: 100%;
  max-width: 920px;
  margin: 16px auto 0;
  text-align: center;
  font-size: 1rem;
  color: var(--muted);
}
.gate-foot-narrow {
  max-width: 540px;
  text-align: left;
}
code {
  font-family: inherit;
  background: transparent;
  padding: 0;
  border: 0;
}
@media (max-width: 780px) and (min-height: 461px) {
  .gate-shell {
    justify-content: flex-start;
    padding: 10px 12px;
  }
  .gate-grid {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .gate-card {
    padding: 10px 12px;
  }
  .brand-row {
    margin-bottom: 4px;
  }
  h1, h2 {
    font-size: 1.5rem;
    margin-bottom: 4px;
  }
  .gate-lead,
  .gate-link-row,
  .gate-foot-extra {
    display: none;
  }
  .gate-alert {
    margin-bottom: 6px;
    padding: 6px 10px;
  }
  .gate-form {
    gap: 6px;
  }
  .field-group {
    gap: 4px;
  }
  input[type="password"], input[type="text"], .btn {
    min-height: 44px;
    padding: 6px 12px;
  }
  .gate-foot {
    margin-top: 8px;
    line-height: 1.3;
  }
}
@media (max-height: 460px) {
  .gate-shell {
    justify-content: flex-start;
    padding: 8px 12px;
  }
  .gate-grid {
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
    gap: 10px;
  }
  .gate-card {
    padding: 10px 14px;
  }
  .brand-row {
    margin-bottom: 6px;
  }
  h1, h2 {
    font-size: 1.5rem;
    margin-bottom: 6px;
  }
  .gate-lead,
  .gate-link-row,
  .gate-foot {
    display: none;
  }
  .gate-alert {
    margin-bottom: 8px;
    padding: 6px 10px;
  }
  .gate-form {
    gap: 8px;
  }
  .field-group {
    gap: 4px;
  }
  input[type="password"], input[type="text"], .btn {
    min-height: 44px;
    padding: 6px 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; }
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
      <span class="gate-foot-extra">Trang này chặn công cụ tìm kiếm (<code>noindex</code>) và không lưu dữ liệu cá nhân. Xem học liệu công khai tại </span>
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
