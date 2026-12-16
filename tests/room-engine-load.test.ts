// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { SAMPLE_DECKS } from '../src/shared/samples';
import { DEFAULT_ROOM_SETTINGS, LIMITS, type QuizQuestion } from '../src/shared/types';
import {
  QuizRoomEngine,
  type RoomStorageAdapter,
  type StoredAnswer,
  type StoredPlayer,
  type StoredQuestionMedia,
  type StoredRoomMeta,
} from '../src/worker/room-engine';

class MemoryRoomStore implements RoomStorageAdapter {
  meta: StoredRoomMeta | null = null;
  questions: QuizQuestion[] = [];
  media = new Map<number, StoredQuestionMedia>();
  players = new Map<string, StoredPlayer>();
  answers = new Map<string, StoredAnswer>();
  alarmAt: number | null = null;

  getMeta() {
    return this.meta ? structuredClone(this.meta) : null;
  }
  saveMeta(meta: StoredRoomMeta) {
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
    let c = 0;
    for (const a of this.answers.values()) {
      const p = this.players.get(a.playerId);
      if (a.questionIndex === questionIndex && p && !p.kicked) c++;
    }
    return c;
  }
  getAnswersForQuestion(questionIndex: number) {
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
    this.alarmAt = ts;
  }
}

describe('QuizRoomEngine — 60-student load, anti-leak, auth, and zero-retention wipe', () => {
  it('handles 60 simultaneous students across all 5 question types with 0 leaks and full wipe', async () => {
    const store = new MemoryRoomStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;
    const deck = SAMPLE_DECKS[0]!;

    const created = await engine.initRoom({
      pin: '482910',
      title: deck.title,
      questions: deck.questions,
      settings: DEFAULT_ROOM_SETTINGS,
      now: t0,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Host token is NEVER stored in plaintext
    expect(store.meta!.hostTokenHash).not.toBe(created.hostToken);
    expect(await engine.verifyHostToken(created.hostToken)).toBe(true);
    expect(await engine.verifyHostToken('wrong-token')).toBe(false);

    // Join 60 students (including duplicate name disambiguation)
    const players: Array<{ id: string; token: string; name: string }> = [];
    for (let i = 0; i < LIMITS.MAX_PLAYERS_PER_ROOM; i++) {
      const name = i < 2 ? 'Minh Anh' : `Học sinh ${i + 1}`;
      const res = await engine.joinPlayer({ name, now: t0 + i * 10 });
      expect(res.ok).toBe(true);
      if (res.ok) players.push({ id: res.playerId, token: res.playerToken, name: res.playerName });
    }
    expect(players[0]!.name).toBe('Minh Anh');
    expect(players[1]!.name).toBe('Minh Anh (2)');

    // 61st student rejected
    const overflow = await engine.joinPlayer({ name: 'HS 61', now: t0 + 1000 });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.code).toBe('room_full');

    // Lock room: reconnect STILL succeeds for existing student
    await engine.toggleLock(true, t0 + 1100);
    const recon = await engine.joinPlayer({
      name: 'Minh Anh',
      reconnectPlayerId: players[0]!.id,
      reconnectToken: players[0]!.token,
      now: t0 + 1200,
    });
    expect(recon.ok && recon.reconnected).toBe(true);

    // Play Q0 (ABCD)
    await engine.startOrNextQuestion(t0 + 2000);
    const pSnap0 = engine.getPlayerSnapshot(players[0]!.id)!;
    const serializedQ0 = JSON.stringify(pSnap0.currentQuestion);
    expect(serializedQ0).not.toContain('"right"');
    expect(pSnap0.revealed).toBeNull();

    // All 60 students submit answers
    const results = await Promise.all(
      players.map((p, idx) =>
        engine.submitAnswer({
          playerId: p.id,
          questionIndex: 0,
          submission: { type: 'ABCD', choice: idx % 2 === 0 ? 1 : 0 },
          now: t0 + 2000 + idx * 100,
        }),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);

    // Duplicate answer rejected
    const dup = await engine.submitAnswer({
      playerId: players[0]!.id,
      questionIndex: 0,
      submission: { type: 'ABCD', choice: 1 },
      now: t0 + 9000,
    });
    expect(dup.ok).toBe(false);

    await engine.revealAnswer(t0 + 10_000);
    const hostSnapReveal = engine.getHostSnapshot(new Set(players.map((p) => p.id)))!;
    expect(hostSnapReveal.revealed?.stats.answeredCount).toBe(60);
    expect(hostSnapReveal.revealed?.stats.correctCount).toBe(30);

    // Advance to Q3 (TEXT) — verify accepted answer NOT leaked to student
    await engine.startOrNextQuestion(t0 + 12_000); // Q1
    await engine.startOrNextQuestion(t0 + 14_000); // Q2 CHECK
    await engine.startOrNextQuestion(t0 + 16_000); // Q3 TEXT
    const pSnapText = engine.getPlayerSnapshot(players[0]!.id)!;
    expect(JSON.stringify(pSnapText.currentQuestion)).not.toContain('5,0');

    // Advance to Q4 (ORDER) — verify opaque tokens only, NO originalIndex
    await engine.startOrNextQuestion(t0 + 18_000);
    const pSnapOrder = engine.getPlayerSnapshot(players[0]!.id)!;
    expect(JSON.stringify(pSnapOrder.currentQuestion)).not.toContain('originalIndex');
    expect(pSnapOrder.currentQuestion?.orderItems?.every((it) => it.token.startsWith('o_'))).toBe(true);

    // Kick player 59
    expect(await engine.kickPlayer(players[59]!.id, t0 + 19_000)).toBe(true);
    expect(await engine.verifyPlayerToken(players[59]!.id, players[59]!.token)).toBeNull();
    const kickedSubmit = await engine.submitAnswer({
      playerId: players[59]!.id,
      questionIndex: 4,
      submission: { type: 'ORDER', tokens: pSnapOrder.currentQuestion!.orderItems!.map((x) => x.token) },
      now: t0 + 19_500,
    });
    expect(kickedSubmit.ok).toBe(false);

    // Export check
    const exp = engine.buildExportPayload()!;
    expect(exp.players).toHaveLength(59); // kicked player excluded
    expect(exp.answers.length).toBe(59);

    // Instant wipeRoom() leaves 0 data
    await engine.wipeRoom();
    expect(store.meta).toBeNull();
    expect(store.questions).toHaveLength(0);
    expect(store.players.size).toBe(0);
    expect(store.answers.size).toBe(0);
    expect(store.alarmAt).toBeNull();
    expect(engine.getPublicStatus(t0 + 20_000).exists).toBe(false);
  });

  it('auto-wipes completely when 2-hour idle TTL alarm fires', async () => {
    const store = new MemoryRoomStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;
    await engine.initRoom({
      pin: '900123',
      title: 'Auto-wipe test',
      questions: SAMPLE_DECKS[1]!.questions,
      settings: DEFAULT_ROOM_SETTINGS,
      now: t0,
    });
    await engine.joinPlayer({ name: 'An', now: t0 + 1000 });

    // Before TTL -> does NOT wipe
    const early = await engine.handleAlarm(t0 + LIMITS.ROOM_IDLE_TTL_MS - 5000);
    expect(early).toBe(false);
    expect(store.meta).not.toBeNull();

    // At/after TTL -> wipes 100%
    const wiped = await engine.handleAlarm(t0 + 1000 + LIMITS.ROOM_IDLE_TTL_MS);
    expect(wiped).toBe(true);
    expect(store.meta).toBeNull();
    expect(store.players.size).toBe(0);
    expect(store.questions).toHaveLength(0);
  });

  it('prevents pre-reveal answer oracle (C-2), rejects malformed submissions & strips junk (C-3)', async () => {
    const store = new MemoryRoomStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;
    const deck = SAMPLE_DECKS[0]!;

    await engine.initRoom({
      pin: '112233',
      title: deck.title,
      questions: deck.questions,
      settings: DEFAULT_ROOM_SETTINGS,
      now: t0,
    });
    const j1 = await engine.joinPlayer({ name: 'Lan', now: t0 + 10 });
    expect(j1.ok).toBe(true);
    if (!j1.ok) return;

    await engine.startOrNextQuestion(t0 + 1000);

    // C-3: malformed WS submissions MUST return ok:false without throwing
    const badPayloads: unknown[] = [
      { type: 'ABCD', choice: 0.5 },
      { type: 'ABCD', choice: '1' },
      { type: 'ABCD' },
      { type: 'CHECK', choices: [0, 1] }, // wrong type for ABCD question
      { type: 'TEXT' },
      { type: 'ORDER', tokens: null },
      null,
      ['ABCD'],
    ];
    for (const bad of badPayloads) {
      const r = await engine.submitAnswer({
        playerId: j1.playerId,
        questionIndex: 0,
        submission: bad,
        now: t0 + 1500,
      });
      expect(r.ok).toBe(false);
    }

    // Valid submission padded with 12 KiB of junk properties -> stripped before persistence
    const bloated = {
      type: 'ABCD',
      choice: 1, // right answer for SAMPLE_DECKS[0] Q0
      junk: 'x'.repeat(12_000),
    };
    const okSub = await engine.submitAnswer({
      playerId: j1.playerId,
      questionIndex: 0,
      submission: bloated,
      now: t0 + 2000,
    });
    expect(okSub.ok).toBe(true);
    const storedAns = store.getPlayerAnswer(j1.playerId, 0)!;
    expect(storedAns.submissionJson).toBe('{"type":"ABCD","choice":1}');

    // C-2: BEFORE revealAnswer(), student snapshot MUST NOT leak score or streak!
    await engine.togglePause(t0 + 2500);
    const midSnap = engine.getPlayerSnapshot(j1.playerId)!;
    expect(midSnap.hasAnswered).toBe(true);
    expect(midSnap.score).toBe(0);
    expect(midSnap.streak).toBe(0);
    expect(midSnap.myLastResult).toBeNull();

    // AFTER revealAnswer(), score/streak update once and NEVER double-count on leaderboard
    await engine.revealAnswer(t0 + 3000);
    const revSnap = engine.getPlayerSnapshot(j1.playerId)!;
    expect(revSnap.score).toBeGreaterThan(0);
    expect(revSnap.streak).toBe(1);
    expect(revSnap.myLastResult?.isCorrect).toBe(true);

    const scoreAfterReveal = revSnap.score;
    await engine.showLeaderboard(t0 + 3500);
    expect(engine.getPlayerSnapshot(j1.playerId)!.score).toBe(scoreAfterReveal);
  });

  it('enforces strict 60-player cap under concurrent joinPlayer burst and 1-winner initRoom (C-4)', async () => {
    const store = new MemoryRoomStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;
    const deck = SAMPLE_DECKS[0]!;

    // 5 concurrent initRoom calls on same PIN -> only 1 succeeds
    const initResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        engine.initRoom({
          pin: '554433',
          title: deck.title,
          questions: deck.questions,
          settings: DEFAULT_ROOM_SETTINGS,
          now: t0,
        }),
      ),
    );
    expect(initResults.filter((r) => r.ok)).toHaveLength(1);

    // 75 concurrent joinPlayer calls -> exactly 60 succeed, 15 fail with room_full
    const joinResults = await Promise.all(
      Array.from({ length: 75 }, (_, i) =>
        engine.joinPlayer({ name: `HS Burst ${i + 1}`, now: t0 + 100 }),
      ),
    );
    const okCount = joinResults.filter((r) => r.ok).length;
    const fullCount = joinResults.filter((r) => !r.ok && r.code === 'room_full').length;
    expect(okCount).toBe(LIMITS.MAX_PLAYERS_PER_ROOM);
    expect(fullCount).toBe(15);
    expect(store.countActivePlayers()).toBe(LIMITS.MAX_PLAYERS_PER_ROOM);
  });

  it('clamps room lifetime to absolute 4h cap and prevents FINISHED reconnect TTL extension (C-6)', async () => {
    const store = new MemoryRoomStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;

    await engine.initRoom({
      pin: '778899',
      title: 'Hard TTL test',
      questions: SAMPLE_DECKS[1]!.questions,
      settings: DEFAULT_ROOM_SETTINGS,
      now: t0,
    });
    const j1 = await engine.joinPlayer({ name: 'Huy', now: t0 + 1000 });
    expect(j1.ok).toBe(true);
    if (!j1.ok) return;

    // Repeated reconnects across 3.5 hours cannot push expiresAt past t0 + 4h
    await engine.joinPlayer({
      name: 'Huy',
      reconnectPlayerId: j1.playerId,
      reconnectToken: j1.playerToken,
      now: t0 + 1.5 * 60 * 60 * 1000,
    });
    await engine.joinPlayer({
      name: 'Huy',
      reconnectPlayerId: j1.playerId,
      reconnectToken: j1.playerToken,
      now: t0 + 3.2 * 60 * 60 * 1000,
    });
    expect(store.meta!.expiresAt).toBe(t0 + LIMITS.MAX_ROOM_LIFETIME_MS);

    // Once FINISHED, student reconnect must NOT extend expiresAt
    await engine.finishGame(t0 + 3.25 * 60 * 60 * 1000);
    const expiryAfterFinish = store.meta!.expiresAt;
    const finRecon = await engine.joinPlayer({
      name: 'Huy',
      reconnectPlayerId: j1.playerId,
      reconnectToken: j1.playerToken,
      now: t0 + 3.5 * 60 * 60 * 1000,
    });
    expect(finRecon.ok && finRecon.reconnected).toBe(true);
    expect(store.meta!.expiresAt).toBe(expiryAfterFinish);
  });
});
