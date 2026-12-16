// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
//
// Regression test suite for Wave 1 (P0: #01-#06) real-world readiness fixes.

import { gzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeLiveRoom, getRoomStatus } from '../src/client/lib/api';
import { QUIZ_DELIMITER, bytesToBase64, decodeCqa } from '../src/shared/cqa';
import { gradeAnswer } from '../src/shared/scoring';
import {
  DEFAULT_ROOM_SETTINGS,
  LIMITS,
  type ABCDAnswer,
  type QuizQuestion,
} from '../src/shared/types';
import {
  findDeckAnswerKeyIssues,
  sanitizeImportedJsonDeck,
  validateQuizDeckForLive,
} from '../src/shared/validation';
import { EphemeralRateLimiter } from '../src/worker/rate-limit';
import {
  QuizRoomEngine,
  type RoomStorageAdapter,
  type StoredAnswer,
  type StoredPlayer,
  type StoredQuestionMedia,
  type StoredRoomMeta,
} from '../src/worker/room-engine';

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

function makeCqaBytes(jsonObj: unknown): Uint8Array {
  const gz = gzipSync(new TextEncoder().encode(JSON.stringify(jsonObj)));
  const out = new Uint8Array(gz.length + QUIZ_DELIMITER.length);
  out.set(gz, 0);
  out.set(QUIZ_DELIMITER, gz.length);
  return out;
}

class CountingRoomStore implements RoomStorageAdapter {
  meta: StoredRoomMeta | null = null;
  questions: QuizQuestion[] = [];
  media = new Map<number, StoredQuestionMedia>();
  players = new Map<string, StoredPlayer>();
  answers = new Map<string, StoredAnswer>();
  alarmAt: number | null = null;

  counts = {
    getMeta: 0,
    saveMeta: 0,
    getQuestion: 0,
    listActivePlayers: 0,
    getAnswersForQuestion: 0,
    countAnswersForQuestion: 0,
    scheduleAlarm: 0,
    transactions: 0,
  };

  resetCounts() {
    for (const k of Object.keys(this.counts) as Array<keyof typeof this.counts>) {
      this.counts[k] = 0;
    }
  }

  getMeta() {
    this.counts.getMeta++;
    return this.meta ? structuredClone(this.meta) : null;
  }
  saveMeta(meta: StoredRoomMeta) {
    this.counts.saveMeta++;
    this.meta = structuredClone(meta);
  }
  setQuestions(qs: QuizQuestion[], media?: Map<number, StoredQuestionMedia>) {
    this.questions = structuredClone(qs);
    this.media.clear();
    if (media) {
      for (const [k, v] of media) {
        this.media.set(k, { mime: v.mime, bytes: new Uint8Array(v.bytes) });
      }
    }
  }
  getQuestion(index: number) {
    this.counts.getQuestion++;
    return this.questions[index] ? structuredClone(this.questions[index]!) : null;
  }
  hasQuestionMedia(index: number) {
    return this.media.has(index);
  }
  getQuestionMedia(index: number) {
    const m = this.media.get(index);
    return m ? { mime: m.mime, bytes: new Uint8Array(m.bytes) } : null;
  }
  getQuestionCount() {
    return this.questions.length;
  }
  getAllQuestionsMeta() {
    return this.questions.map((q, index) => ({ index, type: q.type, question: q.question }));
  }
  getPlayer(id: string) {
    const p = this.players.get(id);
    return p ? structuredClone(p) : null;
  }
  listActivePlayers() {
    this.counts.listActivePlayers++;
    return Array.from(this.players.values())
      .filter((p) => !p.kicked)
      .map((p) => structuredClone(p));
  }
  countActivePlayers() {
    let c = 0;
    for (const p of this.players.values()) if (!p.kicked) c++;
    return c;
  }
  upsertPlayer(p: StoredPlayer) {
    this.players.set(p.id, structuredClone(p));
  }
  insertAnswerIfAbsent(a: StoredAnswer) {
    const key = `${a.playerId}:${a.questionIndex}`;
    if (this.answers.has(key)) return false;
    this.answers.set(key, structuredClone(a));
    return true;
  }
  countAnswersForQuestion(questionIndex: number) {
    this.counts.countAnswersForQuestion++;
    let c = 0;
    for (const a of this.answers.values()) {
      const p = this.players.get(a.playerId);
      if (a.questionIndex === questionIndex && p && !p.kicked) c++;
    }
    return c;
  }
  getAnswersForQuestion(questionIndex: number) {
    this.counts.getAnswersForQuestion++;
    return Array.from(this.answers.values()).filter((a) => {
      const p = this.players.get(a.playerId);
      return a.questionIndex === questionIndex && Boolean(p && !p.kicked);
    });
  }
  getPlayerAnswer(playerId: string, questionIndex: number) {
    return this.answers.get(`${playerId}:${questionIndex}`) ?? null;
  }
  getAllAnswers() {
    return Array.from(this.answers.values());
  }
  runInTransaction<T>(fn: () => T): T {
    this.counts.transactions++;
    return fn();
  }
  async wipeAll() {
    this.meta = null;
    this.questions = [];
    this.media.clear();
    this.players.clear();
    this.answers.clear();
    this.alarmAt = null;
  }
  async scheduleAlarm(ts: number) {
    this.counts.scheduleAlarm++;
    this.alarmAt = ts;
  }
}

describe('P0 #02 — Strict JSON/.cqa boolean & answer-key integrity', () => {
  const flatSettings = { ...DEFAULT_ROOM_SETTINGS, speedScoring: false };

  it('never auto-assigns option A when right flags are all false (JSON & .cqa)', () => {
    const raw = {
      title: 'Toán thử nghiệm',
      questions: [
        {
          question: '2 + 2 = ?',
          time: '20',
          type: 'ABCD',
          answers: [
            { answer: '3', right: false },
            { answer: '4', right: false },
          ],
        },
      ],
    };

    const jsonRes = sanitizeImportedJsonDeck(raw, 'fallback');
    expect(jsonRes.ok).toBe(true);
    if (!jsonRes.ok) return;
    const jsonAnswers = jsonRes.deck.questions[0]!.answers as ABCDAnswer[];
    expect(jsonAnswers.map((a) => a.right)).toEqual([false, false]);
    expect(jsonRes.warnings.length).toBeGreaterThanOrEqual(1);
    expect(validateQuizDeckForLive(jsonRes.deck).ok).toBe(false);
    expect(findDeckAnswerKeyIssues(jsonRes.deck.questions)).toHaveLength(1);
    // Grading option A must NOT award false points
    expect(gradeAnswer(jsonRes.deck.questions[0]!, { type: 'ABCD', choice: 0 }, 0, flatSettings).points).toBe(0);

    const cqaRes = decodeCqa(makeCqaBytes(raw));
    const cqaAnswers = cqaRes.deck.questions[0]!.answers as ABCDAnswer[];
    expect(cqaAnswers.map((a) => a.right)).toEqual([false, false]);
    expect(cqaRes.warnings.length).toBeGreaterThanOrEqual(1);
    expect(validateQuizDeckForLive(cqaRes.deck).ok).toBe(false);
  });

  it('rejects stringified "false"/"true" right values instead of treating "false" as truthy', () => {
    const raw = {
      title: 'Kiểu chuỗi lỗi',
      questions: [
        {
          question: '2 + 2 = ?',
          time: '20',
          type: 'ABCD',
          answers: [
            { answer: '3', right: 'false' },
            { answer: '4', right: 'true' },
          ],
        },
      ],
    };

    // Direct Live validation must fail on non-boolean right
    const directLive = validateQuizDeckForLive(raw);
    expect(directLive.ok).toBe(false);

    // JSON import converts non-boolean to false + emits warning, never dual-right
    const jsonRes = sanitizeImportedJsonDeck(raw, 'fallback');
    expect(jsonRes.ok).toBe(true);
    if (!jsonRes.ok) return;
    const jAns = jsonRes.deck.questions[0]!.answers as ABCDAnswer[];
    expect(jAns.map((a) => a.right)).toEqual([false, false]);
    expect(jsonRes.warnings.some((w) => w.includes('true/false'))).toBe(true);
    expect(validateQuizDeckForLive(jsonRes.deck).ok).toBe(false);

    // .cqa import behaves identically
    const cqaRes = decodeCqa(makeCqaBytes(raw));
    const cAns = cqaRes.deck.questions[0]!.answers as ABCDAnswer[];
    expect(cAns.map((a) => a.right)).toEqual([false, false]);
    expect(cqaRes.warnings.some((w) => w.includes('true/false'))).toBe(true);
    expect(validateQuizDeckForLive(cqaRes.deck).ok).toBe(false);
  });

  it('blocks ABCD with >= 2 right answers while allowing CHECK with >= 2 right answers', () => {
    const abcdDual = {
      title: 'ABCD 2 đáp án',
      questions: [
        {
          question: 'Chọn 1?',
          time: '20',
          type: 'ABCD',
          answers: [
            { answer: 'A', right: true },
            { answer: 'B', right: true },
          ],
        },
      ],
    };
    expect(validateQuizDeckForLive(abcdDual).ok).toBe(false);
    const imp = sanitizeImportedJsonDeck(abcdDual, 'f');
    expect(imp.ok).toBe(true);
    if (imp.ok) {
      expect(imp.warnings.some((w) => w.includes('2 đáp án đúng'))).toBe(true);
      expect(findDeckAnswerKeyIssues(imp.deck.questions)).toHaveLength(1);
    }

    const checkDual = {
      title: 'CHECK 2 đáp án',
      questions: [
        {
          question: 'Chọn nhiều?',
          time: '20',
          type: 'CHECK',
          answers: [
            { answer: 'A', right: true },
            { answer: 'B', right: true },
            { answer: 'C', right: false },
          ],
        },
      ],
    };
    expect(validateQuizDeckForLive(checkDual).ok).toBe(true);
  });
});

describe('P0 #01 & #04 — Pause flow, decoupled media, O(N) broadcast, and SQLite write reduction', () => {
  it('rejects answers while paused without locking out student after resume', async () => {
    const store = new CountingRoomStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;

    await engine.initRoom({
      pin: '223344',
      title: 'Pause Test',
      questions: [
        {
          id: 'q1',
          type: 'ABCD',
          time: '20',
          question: '1 + 1 = ?',
          answers: [
            { answer: '1', right: false },
            { answer: '2', right: true },
          ],
          image: null,
        },
      ],
      settings: DEFAULT_ROOM_SETTINGS,
      now: t0,
    });
    const j = await engine.joinPlayer({ name: 'An', now: t0 + 10 });
    expect(j.ok).toBe(true);
    if (!j.ok) return;

    await engine.startOrNextQuestion(t0 + 100);
    await engine.togglePause(t0 + 2000);

    const pausedSubmit = await engine.submitAnswer({
      playerId: j.playerId,
      questionIndex: 0,
      submission: { type: 'ABCD', choice: 1 },
      now: t0 + 2500,
    });
    expect(pausedSubmit.ok).toBe(false);
    if (!pausedSubmit.ok) expect(pausedSubmit.code).toBe('paused');
    expect(engine.getPlayerSnapshot(j.playerId)!.hasAnswered).toBe(false);

    // Resume and submit successfully
    await engine.togglePause(t0 + 5000);
    const resumedSubmit = await engine.submitAnswer({
      playerId: j.playerId,
      questionIndex: 0,
      submission: { type: 'ABCD', choice: 1 },
      now: t0 + 5500,
    });
    expect(resumedSubmit.ok).toBe(true);
    expect(engine.getPlayerSnapshot(j.playerId)!.hasAnswered).toBe(true);
  });

  it('decouples images from WS snapshots, drops image on REVEAL, removes touch() from submitAnswer, and computes O(N) broadcast bundle once', async () => {
    const store = new CountingRoomStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;
    const pngDataUrl = `data:image/png;base64,${bytesToBase64(TINY_PNG)}`;

    await engine.initRoom({
      pin: '667788',
      title: 'Image & Scale Test',
      questions: [
        {
          id: 'q0',
          type: 'ABCD',
          time: '30',
          question: 'Đồ thị vận tốc?',
          answers: [
            { answer: 'A', right: true },
            { answer: 'B', right: false },
          ],
          image: pngDataUrl,
        },
        {
          id: 'q1',
          type: 'ABCD',
          time: '30',
          question: 'Câu 2 có ảnh?',
          answers: [
            { answer: 'A', right: false },
            { answer: 'B', right: true },
          ],
          image: pngDataUrl,
        },
      ],
      settings: { ...DEFAULT_ROOM_SETTINGS, speedScoring: false },
      now: t0,
    });

    // Stored question JSON must NOT retain base64 image
    expect(store.questions[0]!.image).toBeNull();
    expect(store.hasQuestionMedia(0)).toBe(true);

    // Join 60 students
    const playerIds: string[] = [];
    for (let i = 0; i < LIMITS.MAX_PLAYERS_PER_ROOM; i++) {
      const r = await engine.joinPlayer({ name: `HS ${i + 1}`, now: t0 + i * 5 });
      expect(r.ok).toBe(true);
      if (r.ok) playerIds.push(r.playerId);
    }

    await engine.startOrNextQuestion(t0 + 1000);
    store.resetCounts();

    // O(N) broadcast bundle must touch store O(1) times even when generating 60 player snapshots
    const qBundle = engine.buildBroadcastBundle(new Set(playerIds))!;
    expect(qBundle.hostSnapshot.currentQuestion?.image).toMatch(
      /^\/api\/rooms\/667788\/media\/0\?k=[0-9a-f]{16}$/,
    );
    expect(JSON.stringify(qBundle.hostSnapshot)).not.toContain('data:image/');

    for (const pid of playerIds) {
      const pSnap = qBundle.getPlayerSnapshot(pid)!;
      expect(pSnap.currentQuestion?.image).toBe(qBundle.hostSnapshot.currentQuestion?.image);
    }
    expect(store.counts.getMeta).toBe(1);
    expect(store.counts.listActivePlayers).toBe(1);
    expect(store.counts.getQuestion).toBe(1);
    expect(store.counts.getAnswersForQuestion).toBe(1);

    // Media endpoint access control: only active qIdx + valid nonce
    const nonce = store.meta!.mediaNonce;
    const activeMedia = engine.getActiveQuestionMedia(0, nonce, t0 + 1500);
    expect(activeMedia?.mime).toBe('image/png');
    expect(activeMedia?.bytes.length).toBe(TINY_PNG.length);
    // Future question image must be blocked
    expect(engine.getActiveQuestionMedia(1, nonce, t0 + 1500)).toBeNull();
    // Wrong nonce must be blocked
    expect(engine.getActiveQuestionMedia(0, '0000000000000000', t0 + 1500)).toBeNull();

    // 60 answer submissions must trigger 0 saveMeta, 0 scheduleAlarm, and 0 full getAnswersForQuestion scans
    store.resetCounts();
    for (let i = 0; i < playerIds.length; i++) {
      const sub = await engine.submitAnswer({
        playerId: playerIds[i]!,
        questionIndex: 0,
        submission: { type: 'ABCD', choice: i % 2 },
        now: t0 + 2000 + i * 20,
      });
      expect(sub.ok).toBe(true);
    }
    expect(store.counts.saveMeta).toBe(0);
    expect(store.counts.scheduleAlarm).toBe(0);
    expect(store.counts.getAnswersForQuestion).toBe(0);
    expect(store.counts.countAnswersForQuestion).toBe(60);

    // REVEAL: finalizeCurrentQuestion runs in transaction, image becomes null, and media endpoint returns null
    store.resetCounts();
    await engine.revealAnswer(t0 + 10_000);
    expect(store.counts.transactions).toBe(1);
    expect(engine.getActiveQuestionMedia(0, nonce, t0 + 10_100)).toBeNull();

    store.resetCounts();
    const revBundle = engine.buildBroadcastBundle(new Set(playerIds))!;
    expect(revBundle.hostSnapshot.currentQuestion?.image).toBeNull();
    for (const pid of playerIds) {
      const pSnap = revBundle.getPlayerSnapshot(pid)!;
      expect(pSnap.currentQuestion?.image).toBeNull();
    }
    expect(store.counts.getMeta).toBe(1);
    expect(store.counts.listActivePlayers).toBe(1);
    expect(store.counts.getAnswersForQuestion).toBe(1);
  });
});

describe('P0 #03 & #05 — Two-tier rate limiter, HTTP 429 status handling, and closeLiveRoom confirmation', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('enforces peek() without consuming quota and blocks after maxHits recorded misses', async () => {
    const missLimiter = new EphemeralRateLimiter(3, 60_000, 32);
    const t0 = 1_700_000_000_000;

    // Peek repeatedly without recording -> always allowed
    for (let i = 0; i < 10; i++) {
      expect((await missLimiter.peek('10.0.0.1', t0 + i)).allowed).toBe(true);
    }

    // Record 3 misses -> 4th peek blocks this IP, other IP stays open
    await missLimiter.record('10.0.0.1', t0 + 100);
    await missLimiter.record('10.0.0.1', t0 + 200);
    await missLimiter.record('10.0.0.1', t0 + 300);

    const blocked = await missLimiter.peek('10.0.0.1', t0 + 400);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect((await missLimiter.peek('10.0.0.2', t0 + 400)).allowed).toBe(true);
  });

  it('distinguishes HTTP 429 rate-limit and 5xx network errors from 404 in getRoomStatus()', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ code: 'rate_limited', message: 'Quá nhanh' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
      }),
    ) as unknown as typeof fetch;

    const rlRes = await getRoomStatus('123456');
    expect(rlRes.exists).toBe(false);
    expect(rlRes.rateLimited).toBe(true);
    expect(rlRes.retryAfterSec).toBe(12);

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ exists: false }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    const notFoundRes = await getRoomStatus('123456');
    expect(notFoundRes.exists).toBe(false);
    expect(notFoundRes.rateLimited).toBeUndefined();
    expect(notFoundRes.networkError).toBeUndefined();

    globalThis.fetch = vi.fn(async () =>
      new Response('Service Unavailable', { status: 503 }),
    ) as unknown as typeof fetch;

    const errRes = await getRoomStatus('123456');
    expect(errRes.exists).toBe(false);
    expect(errRes.networkError).toBe(true);
  });

  it('resolves closeLiveRoom() only on confirmed 200 and throws on server/network failure', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, wiped: true, alreadyClosed: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    const ok = await closeLiveRoom('123456', 'secret-token');
    expect(ok).toEqual({ ok: true, alreadyClosed: false });

    globalThis.fetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;

    await expect(closeLiveRoom('123456', 'secret-token')).rejects.toThrow();

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ code: 'unauthorized', message: 'Sai token' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    await expect(closeLiveRoom('123456', 'bad-token')).rejects.toMatchObject({
      status: 403,
      code: 'unauthorized',
    });
  });
});
