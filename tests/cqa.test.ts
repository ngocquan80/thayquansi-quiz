// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { spawnSync } from 'node:child_process';
import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  IMAGE_DELIMITER,
  IMAGE_INDEX_DELIMITER,
  QUIZ_DELIMITER,
  bytesToBase64,
  decodeCqa,
  detectSafeImageMime,
  encodeCqa,
} from '../src/shared/cqa';
import { SAMPLE_DECKS } from '../src/shared/samples';
import type { QuizDeck } from '../src/shared/types';

// Minimal valid 1x1 PNG (67 bytes)
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

describe('.cqa ClassQuiz binary codec', () => {
  it('round-trips all 5 question types with Vietnamese accents, KaTeX, and embedded PNG image', () => {
    const deck: QuizDeck = structuredClone(SAMPLE_DECKS[0]!);
    const pngUrl = `data:image/png;base64,${bytesToBase64(TINY_PNG)}`;
    deck.questions[0]!.image = pngUrl;
    deck.cover_image = pngUrl;

    const encoded = encodeCqa(deck);
    const { deck: decoded, warnings, skippedTypes } = decodeCqa(encoded);

    expect(warnings).toHaveLength(0);
    expect(skippedTypes).toHaveLength(0);
    expect(decoded.title).toBe(deck.title);
    expect(decoded.questions).toHaveLength(deck.questions.length);
    expect(decoded.questions.map((q) => q.type)).toEqual(['ABCD', 'ABCD', 'CHECK', 'TEXT', 'ORDER', 'VOTING']);
    expect(decoded.questions[0]!.image).toBe(pngUrl);
    expect(decoded.cover_image).toBe(pngUrl);
    expect(decoded.questions[0]!.question).toContain('tốc độ trung bình');
  });

  it('safely skips unsupported ClassQuiz types (RANGE, SLIDE) with warnings', () => {
    const upstreamJson = {
      title: 'Đề ClassQuiz gốc có RANGE và SLIDE',
      description: 'Kiểm tra tương thích',
      public: false,
      created_at: '2026-12-01T10:00:00',
      updated_at: '2026-12-01T10:00:00',
      cover_image: null,
      questions: [
        {
          question: 'Câu 1 ABCD hợp lệ?',
          time: '20',
          type: 'ABCD',
          image: null,
          answers: [
            { answer: 'Đúng', right: true },
            { answer: 'Sai', right: false },
          ],
        },
        {
          question: 'Câu RANGE',
          time: '20',
          type: 'RANGE',
          image: null,
          answers: { min: 0, max: 10, min_correct: 4, max_correct: 6 },
        },
        {
          question: 'Slide giới thiệu',
          time: '10',
          type: 'SLIDE',
          image: null,
          answers: '{}',
        },
      ],
    };
    const gz = gzipSync(new TextEncoder().encode(JSON.stringify(upstreamJson)));
    const blob = new Uint8Array(gz.length + QUIZ_DELIMITER.length);
    blob.set(gz, 0);
    blob.set(QUIZ_DELIMITER, gz.length);

    const res = decodeCqa(blob);
    expect(res.deck.questions).toHaveLength(1);
    expect(res.skippedTypes).toEqual(['RANGE', 'SLIDE']);
    expect(res.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('blocks SVG and HTML payloads disguised as images', () => {
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(detectSafeImageMime(svgBytes)).toBeNull();

    const json = {
      title: 'SVG Attack',
      description: '',
      questions: [
        {
          question: 'Test?',
          time: '15',
          type: 'ABCD',
          image: 0,
          answers: [
            { answer: 'A', right: true },
            { answer: 'B', right: false },
          ],
        },
      ],
    };
    const gz = gzipSync(new TextEncoder().encode(JSON.stringify(json)));
    const idx = new TextEncoder().encode('0');
    const total = gz.length + QUIZ_DELIMITER.length + IMAGE_DELIMITER.length + idx.length + IMAGE_INDEX_DELIMITER.length + svgBytes.length;
    const raw = new Uint8Array(total);
    let o = 0;
    for (const p of [gz, QUIZ_DELIMITER, IMAGE_DELIMITER, idx, IMAGE_INDEX_DELIMITER, svgBytes]) {
      raw.set(p, o);
      o += p.length;
    }

    const res = decodeCqa(raw);
    expect(res.deck.questions[0]!.image).toBeNull();
    expect(res.warnings.some((w) => w.includes('SVG'))).toBe(true);
  });

  it('aborts gzip-bomb payloads exceeding 2 MiB uncompressed', () => {
    const huge = new Uint8Array(3 * 1024 * 1024).fill(0x20); // 3 MiB of spaces compresses to ~3 KB!
    const gz = gzipSync(huge, { level: 9 });
    expect(gz.length).toBeLessThan(20_000);
    const raw = new Uint8Array(gz.length + QUIZ_DELIMITER.length);
    raw.set(gz, 0);
    raw.set(QUIZ_DELIMITER, gz.length);

    expect(() => decodeCqa(raw)).toThrow(/vượt quá giới hạn/i);
  });

  it('rejects non-.cqa files cleanly', () => {
    expect(() => decodeCqa(new TextEncoder().encode('hello world'))).toThrow(/không phải định dạng \.cqa/i);
  });

  it('produces binary .cqa readable by exact Python ClassQuiz eximport.py unpack_quiz logic', () => {
    const deck: QuizDeck = structuredClone(SAMPLE_DECKS[0]!);
    deck.questions[0]!.image = `data:image/png;base64,${bytesToBase64(TINY_PNG)}`;
    const encoded = encodeCqa(deck);
    const pyScript = `
import sys, zlib, json
data = sys.stdin.buffer.read()
split_data, images = data.split(b"\\xc7\\xc7\\xc7\\x00", 1)
dec = zlib.decompressobj(wbits=31)
unpacked = dec.decompress(split_data, 2 * 1024 * 1024)
assert not dec.unconsumed_tail and dec.eof
qd = json.loads(unpacked.decode("utf-8"))
imgs = {}
for blk in [b for b in images.split(b"\\xc6\\xc6\\xc6\\x00") if b]:
    idx_b, raw = blk.split(b"\\xc5\\xc5\\x00", 1)
    imgs[int(idx_b.decode("utf-8"))] = raw
assert qd["questions"][0]["image"] == 0
assert imgs[0].startswith(b"\\x89PNG\\r\\n\\x1a\\n")
print(json.dumps({"ok": True, "qCount": len(qd["questions"]), "imgBytes": len(imgs[0])}))
`;
    const run = spawnSync('python', ['-B', '-c', pyScript], { input: Buffer.from(encoded), encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    const parsed = JSON.parse(run.stdout.trim()) as { ok: boolean; qCount: number; imgBytes: number };
    expect(parsed.ok).toBe(true);
    expect(parsed.qCount).toBe(6);
    expect(parsed.imgBytes).toBe(TINY_PNG.length);
  });
});
