// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { validateDisplayName } from '../src/shared/profanity';
import { SAMPLE_DECKS } from '../src/shared/samples';
import { buildCsvReport, gradeAnswer, sanitizeSpreadsheetCell } from '../src/shared/scoring';
import { DEFAULT_ROOM_SETTINGS } from '../src/shared/types';
import { verifyTurnstile } from '../src/worker/turnstile';

describe('Scoring & spreadsheet formula safety', () => {
  it('grades all 5 question types deterministically', () => {
    const deck = SAMPLE_DECKS[0]!;
    // ABCD correct instant = 1000
    const rAbcd = gradeAnswer(deck.questions[0]!, { type: 'ABCD', choice: 1 }, 0, DEFAULT_ROOM_SETTINGS);
    expect(rAbcd.isCorrect).toBe(true);
    expect(rAbcd.points).toBe(1000);

    // ABCD slow (at time limit) = 500 with speedScoring
    const rSlow = gradeAnswer(deck.questions[0]!, { type: 'ABCD', choice: 1 }, 20_000, DEFAULT_ROOM_SETTINGS);
    expect(rSlow.points).toBe(500);

    // ABCD speedScoring OFF = 1000 always
    const rFlat = gradeAnswer(deck.questions[0]!, { type: 'ABCD', choice: 1 }, 19_000, {
      ...DEFAULT_ROOM_SETTINGS,
      speedScoring: false,
    });
    expect(rFlat.points).toBe(1000);

    // CHECK exact vs partial
    const rCheckPartial = gradeAnswer(
      deck.questions[2]!,
      { type: 'CHECK', choices: [0, 2] }, // 2 of 3 right, 0 wrong
      0,
      { ...DEFAULT_ROOM_SETTINGS, partialCheckScoring: true },
    );
    expect(rCheckPartial.isCorrect).toBe(false);
    expect(rCheckPartial.points).toBe(667);

    // TEXT normalizes whitespace & case
    const rText = gradeAnswer(deck.questions[3]!, { type: 'TEXT', text: '  5,0 ' }, 5000, DEFAULT_ROOM_SETTINGS);
    expect(rText.isCorrect).toBe(true);

    // ORDER with opaque shuffled tokens
    const tokenMap = new Map([
      ['tok_a', 0],
      ['tok_b', 1],
      ['tok_c', 2],
      ['tok_d', 3],
    ]);
    const rOrdOk = gradeAnswer(
      deck.questions[4]!,
      { type: 'ORDER', tokens: ['tok_a', 'tok_b', 'tok_c', 'tok_d'] },
      0,
      DEFAULT_ROOM_SETTINGS,
      tokenMap,
    );
    expect(rOrdOk.isCorrect).toBe(true);
    expect(rOrdOk.points).toBe(1000);

    const rOrdBad = gradeAnswer(
      deck.questions[4]!,
      { type: 'ORDER', tokens: ['tok_b', 'tok_a', 'tok_c', 'tok_d'] },
      0,
      DEFAULT_ROOM_SETTINGS,
      tokenMap,
    );
    expect(rOrdBad.isCorrect).toBe(false);
    expect(rOrdBad.points).toBe(0);

    // VOTING always 0 points and isCorrect = null
    const rVote = gradeAnswer(deck.questions[5]!, { type: 'VOTING', choice: 0 }, 1000, DEFAULT_ROOM_SETTINGS);
    expect(rVote.isCorrect).toBeNull();
    expect(rVote.points).toBe(0);
  });

  it('neutralizes OWASP CSV/Excel formula injection payloads', () => {
    expect(sanitizeSpreadsheetCell('=CMD("calc")')).toBe('\'=CMD("calc")');
    expect(sanitizeSpreadsheetCell('+1+2')).toBe("'+1+2");
    expect(sanitizeSpreadsheetCell('-2+3')).toBe("'-2+3");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A5)')).toBe("'@SUM(A1:A5)");
    expect(sanitizeSpreadsheetCell('  =HYPERLINK("http://evil")')).toBe('\'  =HYPERLINK("http://evil")');
    expect(sanitizeSpreadsheetCell('Nguyễn Minh Anh')).toBe('Nguyễn Minh Anh');

    const csv = buildCsvReport({
      title: 'Test',
      pin: '123456',
      exportedAt: '2026-12-08T00:00:00Z',
      questionCount: 1,
      questions: [{ index: 0, type: 'TEXT', question: 'Q1' }],
      players: [
        {
          id: 'p1',
          name: '=1+1',
          score: 1000,
          correctCount: 1,
          streak: 1,
          connected: false,
          lastPoints: 1000,
          lastCorrect: true,
        },
      ],
      answers: [
        {
          playerId: 'p1',
          playerName: '=1+1',
          questionIndex: 0,
          answerDisplay: '+CMD()',
          isCorrect: true,
          points: 1000,
          elapsedMs: 1000,
        },
      ],
    });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("'+CMD()");
  });
});

describe('Vietnamese display name profanity filter', () => {
  it('allows legitimate Vietnamese student names without false positives', () => {
    for (const name of [
      'Nguyễn Hoàng Phúc',
      'Trần Ngọc Bích',
      'Lê Thùy Dung',
      '12 - Đặng Minh Đức',
      'Tổ 1 Lớp Lớn',
      'Bưởi Năm Roi',
      'Phạm Văn Tùng',
      'Võ Quốc Đạt',
    ]) {
      const r = validateDisplayName(name);
      expect(r.ok, `Expected "${name}" to be allowed`).toBe(true);
    }
  });

  it('rejects explicit Vietnamese & English profanity', () => {
    for (const bad of ['dm teacher', 'oc cho 123', 'fuck you', 'vcl qua']) {
      expect(validateDisplayName(bad).ok, `Expected "${bad}" to be blocked`).toBe(false);
    }
  });
});

describe('Turnstile canonical fail-closed verification', () => {
  const mockFetch = (body: unknown, status = 200): typeof fetch =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

  it('rejects dev bypass outside APP_ENV=local or non-loopback hostname', async () => {
    const rProd = await verifyTurnstile({
      token: '',
      secret: undefined,
      remoteIp: null,
      expectedAction: 'create_room',
      expectedHostnamesRaw: 'quiz.thayquansi.id.vn',
      requestHostname: 'quiz.thayquansi.id.vn',
      appEnv: 'pilot',
      devBypass: 'true',
    });
    expect(rProd.ok).toBe(false);

    const rLocal = await verifyTurnstile({
      token: '',
      secret: undefined,
      remoteIp: null,
      expectedAction: 'create_room',
      expectedHostnamesRaw: 'localhost',
      requestHostname: '127.0.0.1',
      appEnv: 'local',
      devBypass: 'true',
    });
    expect(rLocal.ok).toBe(true);
  });

  it('rejects localhost hostname in production allowlist', async () => {
    const r = await verifyTurnstile({
      token: 'valid-tok',
      secret: 'sec-123',
      remoteIp: '1.2.3.4',
      expectedAction: 'create_room',
      expectedHostnamesRaw: 'localhost,127.0.0.1',
      requestHostname: 'quiz.thayquansi.id.vn',
      appEnv: 'pilot',
      devBypass: 'false',
      fetchImpl: mockFetch({ success: true, action: 'create_room', hostname: 'localhost' }),
    });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('turnstile_hostname_unconfigured');
  });

  it('rejects mismatched action, mismatched hostname, and network errors (fail-closed)', async () => {
    const badAction = await verifyTurnstile({
      token: 'tok',
      secret: 'sec',
      remoteIp: '1.2.3.4',
      expectedAction: 'create_room',
      expectedHostnamesRaw: 'quiz.thayquansi.id.vn',
      requestHostname: 'quiz.thayquansi.id.vn',
      appEnv: 'pilot',
      devBypass: 'false',
      fetchImpl: mockFetch({ success: true, action: 'login', hostname: 'quiz.thayquansi.id.vn' }),
    });
    expect(badAction.ok).toBe(false);

    const badHost = await verifyTurnstile({
      token: 'tok',
      secret: 'sec',
      remoteIp: '1.2.3.4',
      expectedAction: 'create_room',
      expectedHostnamesRaw: 'quiz.thayquansi.id.vn',
      requestHostname: 'quiz.thayquansi.id.vn',
      appEnv: 'pilot',
      devBypass: 'false',
      fetchImpl: mockFetch({ success: true, action: 'create_room', hostname: 'evil.example' }),
    });
    expect(badHost.ok).toBe(false);

    const netFail = await verifyTurnstile({
      token: 'tok',
      secret: 'sec',
      remoteIp: '1.2.3.4',
      expectedAction: 'create_room',
      expectedHostnamesRaw: 'quiz.thayquansi.id.vn',
      requestHostname: 'quiz.thayquansi.id.vn',
      appEnv: 'pilot',
      devBypass: 'false',
      fetchImpl: (async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch,
    });
    expect(netFail.ok).toBe(false);

    const good = await verifyTurnstile({
      token: 'tok',
      secret: 'sec',
      remoteIp: '1.2.3.4',
      expectedAction: 'create_room',
      expectedHostnamesRaw: 'quiz.thayquansi.id.vn',
      requestHostname: 'quiz.thayquansi.id.vn',
      appEnv: 'pilot',
      devBypass: 'false',
      fetchImpl: mockFetch({ success: true, action: 'create_room', hostname: 'quiz.thayquansi.id.vn' }),
    });
    expect(good.ok).toBe(true);
  });
});
