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
  type StoredRoomMeta,
} from '../src/worker/room-engine';

class MemoryRoomStore implements RoomStorageAdapter {
  meta: StoredRoomMeta | null = null;
  questions: QuizQuestion[] = [];
  players = new Map<string, StoredPlayer>();
  answers = new Map<string, StoredAnswer>();
  alarmAt: number | null = null;

  getMeta() {
    return this.meta ? structuredClone(this.meta) : null;
  }
  saveMeta(meta: StoredRoomMeta) {
    this.meta = structuredClone(meta);
  }
  setQuestions(qs: QuizQuestion[]) {
    this.questions = structuredClone(qs);
  }
  getQuestion(index: number) {
    return this.questions[index] ? structuredClone(this.questions[index]!) : null;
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
  getAnswersForQuestion(questionIndex: number) {
    return Array.from(this.answers.values()).filter((a) => a.questionIndex === questionIndex);
  }
  getPlayerAnswer(playerId: string, questionIndex: number) {
    return this.answers.get(`${playerId}:${questionIndex}`) ?? null;
  }
  getAllAnswers() {
    return Array.from(this.answers.values());
  }
  async wipeAll() {
    this.meta = null;
    this.questions = [];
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
});
