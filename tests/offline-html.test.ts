// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { buildStandalonePracticeHtml } from '../src/client/lib/offline-html';
import type { QuizDeck } from '../src/shared/types';

describe('Standalone offline .html practice exporter', () => {
  it('escapes script breakout and contains zero external CDN scripts', () => {
    const hostileDeck: QuizDeck = {
      id: 'd1',
      title: 'Đề test </script><script>alert("xss")</script>',
      description: '<img src=x onerror=alert(1)>',
      public: false,
      created_at: '2026-12-08T00:00:00Z',
      updated_at: '2026-12-08T00:00:00Z',
      questions: [
        {
          id: 'q1',
          type: 'ABCD',
          time: '20',
          question: 'Câu hỏi </script><svg onload=alert(1)>',
          image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
          answers: [
            { answer: '<b>A</b>', right: true },
            { answer: 'B', right: false },
          ],
        },
      ],
    };

    const html = buildStandalonePracticeHtml(hostileDeck);
    expect(html).not.toContain('</script><script>alert');
    expect(html).not.toContain('<svg onload=alert(1)>');
    expect(html).toContain('\\u003c/script\\u003e');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
    expect(html).not.toContain('innerHTML');
    // Verifies runtime image allowlist excludes svg+xml
    expect(html).toContain('data:image\\/(?:jpeg|png|webp|gif);base64,');
  });
});
