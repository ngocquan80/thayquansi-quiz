// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import appRaw from '../src/client/App.tsx?raw';
import modalRaw from '../src/client/components/LaunchLiveModal.tsx?raw';
import editorRaw from '../src/client/views/DeckEditorView.tsx?raw';
import homeRaw from '../src/client/views/HomeView.tsx?raw';
import hostRaw from '../src/client/views/HostLiveView.tsx?raw';
import offlineRaw from '../src/client/views/OfflineClassroomView.tsx?raw';
import playerRaw from '../src/client/views/PlayerLiveView.tsx?raw';
import gateRaw from '../src/worker/gate.ts?raw';
import wafGuideRaw from '../docs/CLOUDFLARE-WAF-GUIDE.md?raw';
import { createLiveRoom, joinLiveRoom } from '../src/client/lib/api';
import { buildStandalonePracticeHtml } from '../src/client/lib/offline-html';
import { ANSWER_TILE_THEMES } from '../src/shared/palette';
import { DEFAULT_ROOM_SETTINGS, type QuizDeck } from '../src/shared/types';
import { renderLoginPageHtml } from '../src/worker/login-page';

const stylesRaw = fs.readFileSync(new URL('../src/client/styles.css', import.meta.url), 'utf8');
const faviconRaw = fs.readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8');

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const r = toLin(parseInt(clean.slice(0, 2), 16));
  const g = toLin(parseInt(clean.slice(2, 4), 16));
  const b = toLin(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = hexLuminance(hex1);
  const l2 = hexLuminance(hex2);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function extractRuleBody(css: string, selectorRegex: RegExp): string {
  const m = selectorRegex.exec(css);
  expect(m?.[1], `Missing CSS block for ${selectorRegex}`).toBeTruthy();
  return m![1]!;
}

const sampleDeck: QuizDeck = {
  id: 'd-test',
  title: 'Test deck',
  description: '',
  public: false,
  created_at: '2026-12-16T00:00:00.000Z',
  updated_at: '2026-12-16T00:00:00.000Z',
  questions: [
    {
      id: 'q1',
      type: 'ABCD',
      question: '1 + 1 = ?',
      time: '20',
      image: null,
      answers: [
        { answer: '2', right: true },
        { answer: '3', right: false },
      ],
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave 3 (P2) mobile, WCAG 2.2 AA & WAF regressions', () => {
  it('#14 CSS shrinks mobile header items cleanly under 520px and 400px with ellipsis safety', () => {
    const media520 = /@media \(max-width:\s*520px\)\s*\{([\s\S]*?)\n\}/.exec(stylesRaw)?.[1] ?? '';
    const media400 = /@media \(max-width:\s*400px\)\s*\{([\s\S]*?)\n\}/.exec(stylesRaw)?.[1] ?? '';
    expect(media520).toContain('.brand-btn strong');
    expect(media520).toContain('text-overflow: ellipsis');
    expect(media520).toContain('.top-nav .btn-sm');
    expect(media400).toContain('.top-nav .btn-sm');
    expect(media400).toContain('.nav-link');
  });

  it('#15.1 .input border contrast meets WCAG 2.2 SC 1.4.11 (>= 3.0:1) on white and all card/surface backgrounds', () => {
    const inputBody = extractRuleBody(stylesRaw, /(?:^|\n)\.input\s*\{([^}]*)\}/);
    const borderColor = /border:\s*1\.5px solid (#[0-9a-fA-F]{6});/.exec(inputBody)?.[1];
    expect(borderColor).toBeTruthy();
    for (const bg of ['#ffffff', '#faf8f4', '#f3efe6', '#e7f5ed', '#f7f4ee']) {
      expect(contrastRatio(borderColor!, bg), `${borderColor} vs ${bg}`).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('#15.2 & #15.6 editor and offline inputs have accessible labels and vector chip avoids U+20D7', () => {
    expect(editorRaw).toContain('aria-label={`Phương án bình chọn ${theme.letter}`}');
    expect(editorRaw).toContain('aria-label={`Đáp án chấp nhận ${aIdx + 1}`}');
    expect(editorRaw).toContain('aria-label={`Mục sắp xếp thứ ${aIdx + 1}`}');
    expect(offlineRaw).toContain('htmlFor="offline-text-answer"');
    expect(offlineRaw).toContain('id="offline-text-answer"');
    // Must not use combining U+20D7 which renders as tofu in Be Vietnam Pro
    expect(editorRaw).not.toContain('v\u20d7');
    expect(editorRaw).toContain('className="math-vec-icon"');
  });

  it('#15.3 LaunchLiveModal supports Escape, Tab focus trap, pointerDown backdrop guard, AbortController, and semantic dialog box', () => {
    expect(modalRaw).toContain("e.key === 'Escape'");
    expect(modalRaw).toContain("e.key !== 'Tab'");
    expect(modalRaw).toContain('prevFocused?.isConnected');
    expect(modalRaw).toContain('backdropDownRef');
    expect(modalRaw).toContain('new AbortController()');
    expect(modalRaw).toContain('iframe:not([tabindex="-1"])');
    // role="dialog" must be on the modal-box itself (with ref={dialogRef}), not the backdrop
    expect(modalRaw).toMatch(/ref=\{dialogRef\}[\s\S]{0,120}role="dialog"[\s\S]{0,80}aria-modal="true"/);
  });

  it('#15.4 DeckEditorView implements WAI-ARIA Tabs without hijacking browser modifier shortcuts', () => {
    expect(editorRaw).toContain('role="tablist"');
    expect(editorRaw).toContain('if (e.altKey || e.ctrlKey || e.metaKey) return;');
    expect(editorRaw).toContain('aria-controls="panel-visual"');
    expect(editorRaw).toContain('id="panel-visual" role="tabpanel"');
    expect(editorRaw).toContain('id="panel-paste" role="tabpanel"');
    expect(editorRaw).toContain('id="panel-excel" role="tabpanel"');
    expect(editorRaw).toContain('id="panel-export" role="tabpanel"');
    expect(editorRaw).toContain("e.key === 'ArrowRight'");
    expect(editorRaw).toContain("e.key === 'ArrowLeft'");
    expect(editorRaw).not.toContain('if (multiRight && ans.right)');
  });

  it('#15.5 dual-contrast skip-link across all shells, <main id="main-content"> landmarks, and file inputs removed from Tab order', () => {
    const skipBody = extractRuleBody(stylesRaw, /(?:^|\n)\.skip-link\s*\{([^}]*)\}/);
    const skipFocusBody = extractRuleBody(stylesRaw, /\.skip-link:focus,\s*\n\.skip-link:focus-visible\s*\{([^}]*)\}/);
    expect(skipBody).toContain('background: #ffffff;');
    expect(skipFocusBody).toContain('border: 2px solid var(--ink);');
    expect(skipFocusBody).toContain('outline: 3px solid #ffffff;');
    // Dual ring (#ffffff and #124e96) contrasts >= 3:1 against both .trust-bar (#124e96) and light paper (#faf8f4)
    expect(contrastRatio('#ffffff', '#124e96')).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio('#124e96', '#faf8f4')).toBeGreaterThanOrEqual(3.0);

    for (const [name, src] of [
      ['App', appRaw],
      ['HostLiveView', hostRaw],
      ['OfflineClassroomView', offlineRaw],
      ['PlayerLiveView', playerRaw],
    ] as const) {
      expect(src, `${name} skip-link`).toContain('className="skip-link"');
      expect(src, `${name} main-content`).toContain('id="main-content"');
    }
    expect(playerRaw.match(/<main\s+id="main-content"/g)?.length).toBe(3);

    // Every <input type="file"> element itself must carry tabIndex={-1} and aria-hidden="true"
    const fileInputTags = [
      ...(homeRaw.match(/<input\b[^>]*type="file"[^>]*>/g) ?? []),
      ...(editorRaw.match(/<input\b[^>]*type="file"[^>]*>/g) ?? []),
    ];
    expect(fileInputTags.length).toBe(3);
    for (const tag of fileInputTags) {
      expect(tag).toContain('tabIndex={-1}');
      expect(tag).toContain('aria-hidden="true"');
    }
  });

  it('#15.7 touch targets >= 44px (block-scoped), kick confirmation, static projector tiles, and repeat/shift-safe shortcuts', () => {
    const mathBtnBody = extractRuleBody(stylesRaw, /(?:^|\n)\.math-btn\s*\{([^}]*)\}/);
    const kickBtnBody = extractRuleBody(stylesRaw, /(?:^|\n)\.player-kick-btn\s*\{([^}]*)\}/);
    const btnIconBody = extractRuleBody(stylesRaw, /(?:^|\n)\.btn-icon\s*\{([^}]*)\}/);
    const teamBtnBody = extractRuleBody(stylesRaw, /(?:^|\n)\.team-btns \.btn-sm\s*\{([^}]*)\}/);

    expect(mathBtnBody).toContain('min-width: 44px;');
    expect(mathBtnBody).toContain('min-height: 44px;');
    expect(kickBtnBody).toContain('width: 44px;');
    expect(kickBtnBody).toContain('height: 44px;');
    expect(btnIconBody).toContain('min-width: 44px;');
    expect(btnIconBody).toContain('min-height: 44px;');
    expect(teamBtnBody).toContain('min-width: 44px;');

    expect(hostRaw).toContain('window.confirm(`Mời "${p.name}" rời khỏi phòng?`)');
    expect(hostRaw).toContain('e.repeat');
    expect(hostRaw).toContain('e.shiftKey');
    expect(hostRaw).toContain("target?.closest('button, a[href], summary, [role=\"button\"]')");

    expect(offlineRaw).toContain('s.total === 0');
    expect(offlineRaw).toContain('e.repeat');
    expect(offlineRaw).toContain('e.shiftKey');
    expect(offlineRaw).toContain('answer-tile-static');
  });

  it('#16 Cloudflare WAF guide Free rule uses ONLY Path fields and GET /api/rooms/ excludes /media/', () => {
    const freeRuleMatch = /### Luật ưu tiên #1[\s\S]*?```text\r?\n([\s\S]*?)```/.exec(wafGuideRaw);
    expect(freeRuleMatch?.[1]).toBeTruthy();
    const freeExpr = freeRuleMatch![1]!;
    expect(freeExpr).toContain('starts_with(http.request.uri.path, "/api/rooms/")');
    expect(freeExpr).toContain('ends_with(http.request.uri.path, "/join")');
    expect(freeExpr).not.toContain('http.host');
    expect(freeExpr).not.toContain('http.request.method');
    expect(freeExpr).not.toContain('matches');

    // Pro rule must also avoid http.request.method
    const proRuleMatch = /### Luật bổ sung trên gói \*\*Pro\*\*[\s\S]*?```text\r?\n([\s\S]*?)```/.exec(wafGuideRaw);
    expect(proRuleMatch?.[1]).toBeTruthy();
    expect(proRuleMatch![1]!).not.toContain('http.request.method');

    // Lookup rule must explicitly exclude /media/
    expect(wafGuideRaw).toContain('/media/');
    expect(wafGuideRaw).toContain('cf-mitigated');
  });

  it('#16 client API handles non-JSON Cloudflare WAF 429 and 403 cf-mitigated cleanly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>Error 1015 Rate limited</html>', {
        status: 429,
        headers: { 'content-type': 'text/html' },
      }),
    );
    await expect(joinLiveRoom('123456', 'An')).rejects.toMatchObject({
      status: 429,
      code: 'rate_limited',
      message: expect.stringContaining('nhiều lượt vào phòng'),
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>Just a moment...</html>', {
        status: 403,
        headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
      }),
    );
    await expect(joinLiveRoom('123456', 'An')).rejects.toMatchObject({
      status: 403,
      code: 'waf_challenge',
      message: expect.stringContaining('bộ lọc chống bot'),
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>Just a moment...</html>', {
        status: 403,
        headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
      }),
    );
    await expect(createLiveRoom(sampleDeck, DEFAULT_ROOM_SETTINGS, 'tok')).rejects.toMatchObject({
      status: 403,
      code: 'waf_challenge',
    });
  });

  it('#17 Drafting Paper & Blueprint Ink v3 parity: 0% UI red, WCAG AAA tile contrast, Lora+BeVietnamPro, clean SVG & login gate', () => {
    const forbiddenReds = ['#b8292f', '#992026', '#e05a47', '#a63d2f', '#fdecec', '#7a181d', '#9e4726', '#b91c1c', '#dc2626', '#ef4444'];
    // 1. Answer tile palette A-F: >= 7.0:1 AAA and 0% red
    for (const tile of ANSWER_TILE_THEMES) {
      expect(contrastRatio(tile.bg, tile.fg), `${tile.letter} ${tile.bg}`).toBeGreaterThanOrEqual(7.0);
      expect(contrastRatio(tile.bgHover, tile.fg), `${tile.letter} hover ${tile.bgHover}`).toBeGreaterThanOrEqual(7.0);
      expect(forbiddenReds).not.toContain(tile.bg.toLowerCase());
    }
    // 2. Favicon SVG: Drafting Paper v3 Blueprint Ink #124E96, 0% red
    expect(faviconRaw).toContain('#124E96');
    for (const red of forbiddenReds) {
      expect(faviconRaw.toLowerCase()).not.toContain(red);
    }
    // 3. Stage question heading uses Lora serif, answer tiles use 400 weight
    const qTextBody = extractRuleBody(stylesRaw, /(?:^|\n)\.stage-question-text\s*\{([^}]*)\}/);
    expect(qTextBody).toContain('font-family: var(--font-serif);');
    const ansTileBody = extractRuleBody(stylesRaw, /(?:^|\n)\.answer-tile\s*\{([^}]*)\}/);
    expect(ansTileBody).toContain('font-weight: 400;');
    // 4. Standalone offline HTML & login gate: 0% red, 0% Georgia
    const offlineHtml = buildStandalonePracticeHtml(sampleDeck);
    const loginHtml = renderLoginPageHtml({ nextPath: '/', errorMessage: 'Sai mật khẩu' });
    for (const red of forbiddenReds) {
      expect(offlineHtml.toLowerCase()).not.toContain(red);
      expect(loginHtml.toLowerCase()).not.toContain(red);
    }
    expect(loginHtml).not.toContain('Georgia');
    expect(loginHtml).not.toContain('text-transform: uppercase');
    expect(loginHtml).toContain('#124e96');
    expect(loginHtml).toContain('#6e5423');
  });

  it('#18 Gate 1-4 regressions: self-hosted WOFF2 on /login & offline HTML, 100dvh, Vietnamese question-type labels, zero IndexedDB jargon', () => {
    const offlineHtml = buildStandalonePracticeHtml(sampleDeck);
    const loginHtml = renderLoginPageHtml({ nextPath: '/', errorMessage: 'Sai mật khẩu' });

    // Self-hosted fonts on /login + matching CSP font-src 'self' + 100dvh
    expect(gateRaw).toContain("font-src 'self';");
    expect(loginHtml).toContain('/fonts/lora-vietnamese-700-normal.woff2');
    expect(loginHtml).toContain('/fonts/be-vietnam-pro-vietnamese-400-normal.woff2');
    expect(loginHtml).toContain('100dvh');
    expect(loginHtml).not.toContain('100vh');

    // Embedded base64 WOFF2 fonts & localized question types on standalone offline HTML
    expect(offlineHtml).toContain('data:font/woff2;base64,');
    expect(offlineHtml).toContain('Trắc nghiệm (1 đáp án)');

    // Visible UI localizes question types and omits raw IndexedDB jargon
    expect(offlineRaw).toContain('QUESTION_TYPE_LABELS[currentQ.type]');
    expect(hostRaw).toContain('QUESTION_TYPE_LABELS[state.currentQuestion.type]');
    expect(editorRaw).toContain('QUESTION_TYPE_SHORT_LABELS[q.type]');
    expect(homeRaw).not.toContain('IndexedDB');
  });
});
