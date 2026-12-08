// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { buildStandalonePracticeHtml } from '../src/client/lib/offline-html';
import type { QuizDeck } from '../src/shared/types';
import { sanitizeImportedJsonDeck } from '../src/shared/validation';

describe('Standalone offline .html practice exporter', () => {
  it('escapes script breakout, strips SVG images before embedding, and has zero external CDNs', () => {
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
    expect(html).not.toContain('data:image/svg+xml');
    expect(html).toContain('\\u003c/script\\u003e');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
    expect(html).not.toContain('innerHTML');
    // Verifies runtime image allowlist excludes svg+xml
    expect(html).toContain('data:image\\/(?:jpeg|png|webp|gif);base64,');
  });

  it('sanitizes untrusted JSON deck imports by stripping SVG and external URL images (C-7)', () => {
    const res = sanitizeImportedJsonDeck(
      {
        title: '  Đề nhập JSON  ',
        questions: [
          {
            type: 'ABCD',
            question: 'Câu 1 có ảnh SVG độc hại',
            time: '20',
            image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
            answers: [
              { answer: 'Đáp án A', right: true },
              { answer: 'Đáp án B', right: false },
            ],
          },
          {
            type: 'ABCD',
            question: 'Câu 2 có URL ngoài',
            image: 'https://evil.example/track.png',
            answers: [
              { answer: 'A', right: true },
              { answer: 'B', right: false },
            ],
          },
          {
            type: 'UNKNOWN_TYPE',
            question: 'Câu lỗi dạng',
            answers: [],
          },
        ],
      },
      'fallback',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.deck.questions).toHaveLength(2);
    expect(res.deck.questions[0]!.image).toBeNull();
    expect(res.deck.questions[1]!.image).toBeNull();
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);
  });
});
