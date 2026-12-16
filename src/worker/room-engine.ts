// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
//
// Pure ephemeral Live Quiz room engine backed by a pluggable SQLite/in-memory store.
// Used identically by QuizRoomDO (SQLite Durable Object) and Vitest 60-player load tests.

import { parseDataImageUrl } from '../shared/cqa';
import { validateDisplayName } from '../shared/profanity';
import { gradeAnswer, sanitizeAnswerSubmission } from '../shared/scoring';
import {
  LIMITS,
  type ABCDAnswer,
  type AnswerSubmission,
  type OrderAnswer,
  type PlayerSummary,
  type PublicOrderItem,
  type PublicQuestion,
  type QuizQuestion,
  type RevealedQuestion,
  type RoomExportAnswer,
  type RoomExportPayload,
  type RoomPhase,
  type RoomSettings,
  type RoomSnapshotForHost,
  type RoomSnapshotForPlayer,
  type TextAnswer,
  type VotingAnswer,
} from '../shared/types';
import { cryptoShuffle, randomTokenHex, sha256Hex, timingSafeEqualStr } from './security';

export interface StoredRoomMeta {
  pin: string;
  title: string;
  hostTokenHash: string;
  settings: RoomSettings;
  phase: RoomPhase;
  locked: boolean;
  questionIndex: number;
  questionStartedAt: number | null;
  questionEndsAt: number | null;
  pausedRemainingMs: number | null;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  // Shuffled opaque ORDER token mapping for the active question only
  orderTokensJson: string | null;
  // Highest questionIndex whose points/streak have been applied to room_players (prevents pre-reveal oracle)
  scoredQuestionIndex: number;
  // Per-room opaque nonce gating /api/rooms/:pin/media/:qIdx?k=...
  mediaNonce: string;
}

export interface StoredQuestionMedia {
  mime: string;
  bytes: Uint8Array;
}

export interface StoredPlayer {
  id: string;
  name: string;
  tokenHash: string;
  score: number;
  correctCount: number;
  streak: number;
  lastPoints: number;
  lastCorrect: boolean | null;
  lastQuestionIdx: number;
  kicked: boolean;
  joinedAt: number;
}

export interface StoredAnswer {
  playerId: string;
  questionIndex: number;
  submissionJson: string;
  answerDisplay: string;
  isCorrect: boolean | null;
  points: number;
  elapsedMs: number;
  submittedAt: number;
}

export interface RoomStorageAdapter {
  getMeta(): StoredRoomMeta | null;
  saveMeta(meta: StoredRoomMeta): void;
  setQuestions(questions: QuizQuestion[], media?: Map<number, StoredQuestionMedia>): void;
  getQuestion(index: number): QuizQuestion | null;
  hasQuestionMedia(index: number): boolean;
  getQuestionMedia(index: number): StoredQuestionMedia | null;
  getQuestionCount(): number;
  getAllQuestionsMeta(): Array<{ index: number; type: QuizQuestion['type']; question: string }>;
  getPlayer(id: string): StoredPlayer | null;
  listActivePlayers(): StoredPlayer[];
  countActivePlayers(): number;
  upsertPlayer(player: StoredPlayer): void;
  insertAnswerIfAbsent(answer: StoredAnswer): boolean;
  countAnswersForQuestion(questionIndex: number): number;
  getAnswersForQuestion(questionIndex: number): StoredAnswer[];
  getPlayerAnswer(playerId: string, questionIndex: number): StoredAnswer | null;
  getAllAnswers(): StoredAnswer[];
  runInTransaction?<T>(fn: () => T): T;
  wipeAll(): Promise<void>;
  scheduleAlarm(timestampMs: number): Promise<void>;
}

export interface BroadcastBundle {
  hostSnapshot: RoomSnapshotForHost;
  getPlayerSnapshot: (playerId: string) => RoomSnapshotForPlayer | null;
}

interface OrderMappingEntry {
  token: string;
  originalIndex: number;
  answer: string;
  color?: string;
}

function buildPublicQuestion(
  q: QuizQuestion,
  questionIndex: number,
  totalQuestions: number,
  showAnswersOnPhone: boolean,
  orderMapping: OrderMappingEntry[] | null,
  imageUrl: string | null,
): PublicQuestion {
  const base: PublicQuestion = {
    questionIndex,
    totalQuestions,
    type: q.type,
    question: q.question,
    timeLimitSec: Math.max(LIMITS.MIN_TIME_SEC, Number(q.time) || LIMITS.DEFAULT_TIME_SEC),
    image: imageUrl,
    showAnswersOnPhone,
  };

  if (q.type === 'ABCD' || q.type === 'CHECK') {
    const opts = q.answers as ABCDAnswer[];
    // CRITICAL: NEVER include `right` in PublicQuestion!
    base.options = opts.map((o, idx) => ({
      index: idx,
      answer: o.answer,
      ...(o.color ? { color: o.color } : {}),
    }));
  } else if (q.type === 'VOTING') {
    const opts = q.answers as VotingAnswer[];
    base.options = opts.map((o, idx) => ({
      index: idx,
      answer: o.answer,
      ...(o.color ? { color: o.color } : {}),
    }));
  } else if (q.type === 'ORDER' && orderMapping) {
    // CRITICAL: opaque randomized tokens only, never originalIndex!
    base.orderItems = orderMapping.map(
      (m): PublicOrderItem => ({
        token: m.token,
        answer: m.answer,
        ...(m.color ? { color: m.color } : {}),
      }),
    );
  }
  // TEXT intentionally sends zero accepted answers while QUESTION is live
  return base;
}

function createOrderMapping(q: QuizQuestion): OrderMappingEntry[] | null {
  if (q.type !== 'ORDER') return null;
  const items = q.answers as OrderAnswer[];
  const tagged = items.map((item, idx) => ({
    token: `o_${randomTokenHex(6)}`,
    originalIndex: idx,
    answer: item.answer,
    ...(item.color ? { color: item.color } : {}),
  }));
  // Shuffle until different from original if > 1 item (up to 4 tries so short lists feel shuffled)
  let shuffled = cryptoShuffle(tagged);
  if (shuffled.length > 1) {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (shuffled.some((m, pos) => m.originalIndex !== pos)) break;
      shuffled = cryptoShuffle(tagged);
    }
  }
  return shuffled;
}

function parseOrderMapping(json: string | null): OrderMappingEntry[] | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as OrderMappingEntry[];
  } catch {
    return null;
  }
}

export class QuizRoomEngine {
  constructor(private readonly store: RoomStorageAdapter) {}

  private runTx<T>(fn: () => T): T {
    return this.store.runInTransaction ? this.store.runInTransaction(fn) : fn();
  }

  private resolveQuestionImageUrl(meta: StoredRoomMeta, hasMedia: boolean): string | null {
    // Only expose media URL during active QUESTION phase; REVEAL never renders images.
    if (meta.phase !== 'QUESTION' || meta.questionIndex < 0 || !hasMedia || !meta.mediaNonce) {
      return null;
    }
    return `/api/rooms/${meta.pin}/media/${meta.questionIndex}?k=${meta.mediaNonce}`;
  }

  async initRoom(params: {
    pin: string;
    title: string;
    questions: QuizQuestion[];
    settings: RoomSettings;
    now?: number;
  }): Promise<{ ok: true; hostToken: string; expiresAt: number } | { ok: false; code: string }> {
    // Pre-compute async crypto BEFORE reading/mutating room state to avoid TOCTOU races
    const hostToken = randomTokenHex(32);
    const hostTokenHash = await sha256Hex(hostToken);
    const mediaNonce = randomTokenHex(8);

    // Extract raw binary media out of question JSON so WS frames and getQuestion() stay tiny
    const mediaMap = new Map<number, StoredQuestionMedia>();
    const strippedQuestions: QuizQuestion[] = params.questions.map((q, idx) => {
      if (q.image) {
        const parsed = parseDataImageUrl(q.image);
        if (parsed) {
          mediaMap.set(idx, { mime: parsed.mime, bytes: parsed.bytes });
        }
      }
      return { ...q, image: null };
    });

    const now = params.now ?? Date.now();
    const existing = this.store.getMeta();
    if (existing && existing.expiresAt > now) {
      return { ok: false, code: 'pin_in_use' };
    }
    if (existing) {
      await this.store.wipeAll();
      // Re-verify synchronously after awaiting wipeAll()
      const afterWipe = this.store.getMeta();
      if (afterWipe && afterWipe.expiresAt > now) {
        return { ok: false, code: 'pin_in_use' };
      }
    }

    const expiresAt = now + LIMITS.ROOM_IDLE_TTL_MS;

    this.runTx(() => {
      this.store.saveMeta({
        pin: params.pin,
        title: params.title,
        hostTokenHash,
        settings: params.settings,
        phase: 'LOBBY',
        locked: false,
        questionIndex: -1,
        questionStartedAt: null,
        questionEndsAt: null,
        pausedRemainingMs: null,
        createdAt: now,
        lastActivityAt: now,
        expiresAt,
        orderTokensJson: null,
        scoredQuestionIndex: -1,
        mediaNonce,
      });
      this.store.setQuestions(strippedQuestions, mediaMap);
    });
    await this.store.scheduleAlarm(expiresAt);
    return { ok: true, hostToken, expiresAt };
  }

  getActiveQuestionMedia(
    questionIndex: number,
    mediaKey: string,
    now = Date.now(),
  ): StoredQuestionMedia | null {
    const meta = this.store.getMeta();
    if (!meta || meta.expiresAt <= now) return null;
    if (meta.phase !== 'QUESTION') return null;
    if (!Number.isInteger(questionIndex) || questionIndex !== meta.questionIndex) return null;
    if (!meta.mediaNonce || !mediaKey || mediaKey.length > 64) return null;
    if (!timingSafeEqualStr(mediaKey, meta.mediaNonce)) return null;
    return this.store.getQuestionMedia(questionIndex);
  }

  getPublicStatus(now = Date.now()) {
    const meta = this.store.getMeta();
    if (!meta || meta.expiresAt <= now) {
      return { exists: false as const };
    }
    return {
      exists: true as const,
      title: meta.title,
      phase: meta.phase,
      locked: meta.locked,
      playerCount: this.store.countActivePlayers(),
      maxPlayers: LIMITS.MAX_PLAYERS_PER_ROOM,
      askStudentCode: meta.settings.askStudentCode,
    };
  }

  async verifyHostToken(token: string): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta || !token || token.length > 128) return false;
    const hash = await sha256Hex(token);
    return timingSafeEqualStr(hash, meta.hostTokenHash);
  }

  async verifyPlayerToken(playerId: string, token: string): Promise<StoredPlayer | null> {
    if (!playerId || !token || token.length > 128) return null;
    const player = this.store.getPlayer(playerId);
    if (!player || player.kicked) return null;
    const hash = await sha256Hex(token);
    return timingSafeEqualStr(hash, player.tokenHash) ? player : null;
  }

  async joinPlayer(params: {
    name: string;
    reconnectPlayerId?: string;
    reconnectToken?: string;
    now?: number;
  }): Promise<
    | { ok: true; playerId: string; playerToken: string; playerName: string; title: string; reconnected: boolean }
    | { ok: false; code: string; message: string }
  > {
    // Pre-compute ALL async SHA-256 hashes BEFORE checking meta/capacity/lock so the
    // check-then-insert critical section executes 100% synchronously (zero TOCTOU race).
    const reconnectTokenHash =
      params.reconnectPlayerId && params.reconnectToken && params.reconnectToken.length <= 128
        ? await sha256Hex(params.reconnectToken)
        : null;
    const playerId = `p_${randomTokenHex(8)}`;
    const playerToken = randomTokenHex(24);
    const tokenHash = await sha256Hex(playerToken);

    const now = params.now ?? Date.now();
    const meta = this.store.getMeta();
    if (!meta || meta.expiresAt <= now) {
      return { ok: false, code: 'room_not_found', message: 'Phòng không tồn tại hoặc đã tự xóa sau khi kết thúc.' };
    }

    // Attempt reconnect first (allowed even if room is locked; NEVER extends TTL once FINISHED)
    if (params.reconnectPlayerId && params.reconnectToken && reconnectTokenHash) {
      const existing = this.store.getPlayer(params.reconnectPlayerId);
      if (existing && !existing.kicked && timingSafeEqualStr(reconnectTokenHash, existing.tokenHash)) {
        if (meta.phase !== 'FINISHED') {
          await this.touch(meta, now);
        }
        return {
          ok: true,
          playerId: existing.id,
          playerToken: params.reconnectToken,
          playerName: existing.name,
          title: meta.title,
          reconnected: true,
        };
      }
    }

    if (meta.phase === 'FINISHED') {
      return { ok: false, code: 'room_finished', message: 'Trò chơi đã kết thúc.' };
    }
    if (meta.locked) {
      return { ok: false, code: 'room_locked', message: 'Giáo viên đã khóa phòng, không nhận thêm người tham gia.' };
    }

    const activePlayers = this.store.listActivePlayers();
    if (activePlayers.length >= LIMITS.MAX_PLAYERS_PER_ROOM) {
      return {
        ok: false,
        code: 'room_full',
        message: `Phòng đã đủ tối đa ${LIMITS.MAX_PLAYERS_PER_ROOM} học sinh.`,
      };
    }

    const nameCheck = validateDisplayName(params.name);
    if (!nameCheck.ok) {
      return { ok: false, code: 'invalid_name', message: nameCheck.message };
    }

    // Disambiguate duplicate display names gracefully (e.g. "Minh" -> "Minh (2)")
    let finalName = nameCheck.name;
    const lowerUsed = new Set(activePlayers.map((p) => p.name.toLocaleLowerCase('vi-VN')));
    if (lowerUsed.has(finalName.toLocaleLowerCase('vi-VN'))) {
      let suffix = 2;
      while (suffix <= 99) {
        const candidate = `${nameCheck.name.slice(0, LIMITS.MAX_NAME_LENGTH - 5)} (${suffix})`;
        if (!lowerUsed.has(candidate.toLocaleLowerCase('vi-VN'))) {
          finalName = candidate;
          break;
        }
        suffix++;
      }
    }

    this.store.upsertPlayer({
      id: playerId,
      name: finalName,
      tokenHash,
      score: 0,
      correctCount: 0,
      streak: 0,
      lastPoints: 0,
      lastCorrect: null,
      lastQuestionIdx: -1,
      kicked: false,
      joinedAt: now,
    });
    await this.touch(meta, now);

    return {
      ok: true,
      playerId,
      playerToken,
      playerName: finalName,
      title: meta.title,
      reconnected: false,
    };
  }

  /**
   * Commits scores/streaks for the active question into room_players ONLY when leaving
   * QUESTION phase (eliminates pre-reveal answer oracle via reconnect/pause snapshots).
   * MUST be called inside runTx() alongside saveMeta(meta) so player updates and
   * meta.scoredQuestionIndex commit atomically.
   */
  private finalizeCurrentQuestion(meta: StoredRoomMeta): void {
    if (meta.questionIndex < 0 || meta.questionIndex <= meta.scoredQuestionIndex) {
      return;
    }
    const q = this.store.getQuestion(meta.questionIndex);
    const answers = this.store.getAnswersForQuestion(meta.questionIndex);
    const answerByPlayer = new Map(answers.map((a) => [a.playerId, a]));

    for (const p of this.store.listActivePlayers()) {
      const ans = answerByPlayer.get(p.id);
      if (ans) {
        p.score += ans.points;
        if (ans.isCorrect === true) {
          p.correctCount += 1;
          p.streak += 1;
        } else if (ans.isCorrect === false) {
          p.streak = 0;
        }
        p.lastPoints = ans.points;
        p.lastCorrect = ans.isCorrect;
        p.lastQuestionIdx = meta.questionIndex;
        this.store.upsertPlayer(p);
      } else if (q && q.type !== 'VOTING') {
        p.streak = 0;
        p.lastPoints = 0;
        p.lastCorrect = false;
        p.lastQuestionIdx = meta.questionIndex;
        this.store.upsertPlayer(p);
      }
    }
    meta.scoredQuestionIndex = meta.questionIndex;
  }

  async startOrNextQuestion(now = Date.now()): Promise<{ ok: boolean; phase?: RoomPhase; message?: string }> {
    const meta = this.store.getMeta();
    if (!meta) return { ok: false, message: 'Phòng không tồn tại.' };

    const total = this.store.getQuestionCount();
    const nextIdx = meta.phase === 'LOBBY' ? 0 : meta.questionIndex + 1;
    if (nextIdx >= total) {
      this.runTx(() => {
        if (meta.phase === 'QUESTION') {
          this.finalizeCurrentQuestion(meta);
        }
        meta.phase = 'FINISHED';
        meta.questionStartedAt = null;
        meta.questionEndsAt = null;
        meta.pausedRemainingMs = null;
        this.applyTouchFields(meta, now);
        this.store.saveMeta(meta);
      });
      await this.store.scheduleAlarm(meta.expiresAt);
      return { ok: true, phase: 'FINISHED' };
    }

    const q = this.store.getQuestion(nextIdx);
    if (!q) return { ok: false, message: 'Không tìm thấy câu hỏi tiếp theo.' };

    const limitSec = Math.max(LIMITS.MIN_TIME_SEC, Number(q.time) || LIMITS.DEFAULT_TIME_SEC);
    const orderMapping = createOrderMapping(q);

    this.runTx(() => {
      if (meta.phase === 'QUESTION') {
        this.finalizeCurrentQuestion(meta);
      }
      meta.phase = 'QUESTION';
      meta.questionIndex = nextIdx;
      meta.questionStartedAt = now;
      meta.questionEndsAt = now + limitSec * 1000;
      meta.pausedRemainingMs = null;
      meta.orderTokensJson = orderMapping ? JSON.stringify(orderMapping) : null;
      this.applyTouchFields(meta, now);
      this.store.saveMeta(meta);
    });
    await this.store.scheduleAlarm(meta.expiresAt);
    return { ok: true, phase: 'QUESTION' };
  }

  async revealAnswer(now = Date.now()): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta || meta.phase !== 'QUESTION') return false;
    this.runTx(() => {
      this.finalizeCurrentQuestion(meta);
      meta.phase = 'REVEAL';
      meta.pausedRemainingMs = null;
      meta.questionEndsAt = now;
      this.applyTouchFields(meta, now);
      this.store.saveMeta(meta);
    });
    await this.store.scheduleAlarm(meta.expiresAt);
    return true;
  }

  async showLeaderboard(now = Date.now()): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta || (meta.phase !== 'REVEAL' && meta.phase !== 'QUESTION')) return false;
    if (meta.phase === 'QUESTION') {
      await this.revealAnswer(now);
    }
    const fresh = this.store.getMeta();
    if (!fresh) return false;
    fresh.phase = 'LEADERBOARD';
    await this.touch(fresh, now);
    return true;
  }

  async togglePause(now = Date.now()): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta || meta.phase !== 'QUESTION') return false;
    if (meta.pausedRemainingMs !== null) {
      meta.questionEndsAt = now + meta.pausedRemainingMs;
      meta.pausedRemainingMs = null;
    } else if (meta.questionEndsAt !== null) {
      const remaining = meta.questionEndsAt - now;
      if (remaining <= 0) return false;
      meta.pausedRemainingMs = Math.max(1000, remaining);
      meta.questionEndsAt = null;
    }
    await this.touch(meta, now);
    return true;
  }

  async toggleLock(locked: boolean, now = Date.now()): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta) return false;
    meta.locked = locked;
    await this.touch(meta, now);
    return true;
  }

  async kickPlayer(playerId: string, now = Date.now()): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta) return false;
    const p = this.store.getPlayer(playerId);
    if (!p || p.kicked) return false;
    p.kicked = true;
    this.store.upsertPlayer(p);
    await this.touch(meta, now);
    return true;
  }

  async finishGame(now = Date.now()): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta) return false;
    this.runTx(() => {
      if (meta.phase === 'QUESTION') {
        this.finalizeCurrentQuestion(meta);
      }
      meta.phase = 'FINISHED';
      meta.pausedRemainingMs = null;
      meta.questionEndsAt = null;
      this.applyTouchFields(meta, now);
      this.store.saveMeta(meta);
    });
    await this.store.scheduleAlarm(meta.expiresAt);
    return true;
  }

  async submitAnswer(params: {
    playerId: string;
    questionIndex: number;
    submission: unknown;
    now?: number;
  }): Promise<
    | { ok: true; answeredCount: number; totalPlayers: number; allAnswered: boolean }
    | { ok: false; code: string; message: string }
  > {
    const now = params.now ?? Date.now();
    const meta = this.store.getMeta();
    if (!meta || meta.phase !== 'QUESTION') {
      return { ok: false, code: 'not_accepting', message: 'Hiện không ở thời gian trả lời câu hỏi.' };
    }
    if (!Number.isInteger(params.questionIndex) || params.questionIndex !== meta.questionIndex) {
      return { ok: false, code: 'wrong_question', message: 'Câu hỏi này đã đóng.' };
    }
    if (meta.pausedRemainingMs !== null) {
      return { ok: false, code: 'paused', message: 'Giáo viên đang tạm dừng đồng hồ.' };
    }
    // Small 1.5s grace window for 4G latency
    if (meta.questionEndsAt !== null && now > meta.questionEndsAt + 1500) {
      return { ok: false, code: 'time_up', message: 'Đã hết thời gian trả lời câu này.' };
    }

    const player = this.store.getPlayer(params.playerId);
    if (!player || player.kicked) {
      return { ok: false, code: 'not_in_room', message: 'Bạn không còn trong phòng.' };
    }

    const q = this.store.getQuestion(meta.questionIndex);
    if (!q) {
      return { ok: false, code: 'missing_question', message: 'Không tìm thấy câu hỏi.' };
    }

    const cleanSub = sanitizeAnswerSubmission(params.submission, q);
    if (!cleanSub) {
      return { ok: false, code: 'invalid_submission', message: 'Định dạng đáp án không hợp lệ.' };
    }

    const limitSec = Math.max(LIMITS.MIN_TIME_SEC, Number(q.time) || LIMITS.DEFAULT_TIME_SEC);
    const remainingMs = meta.questionEndsAt !== null ? Math.max(0, meta.questionEndsAt - now) : 0;
    const elapsedMs = Math.max(0, limitSec * 1000 - remainingMs);

    let orderMap: Map<string, number> | undefined;
    if (q.type === 'ORDER') {
      const mapping = parseOrderMapping(meta.orderTokensJson);
      orderMap = new Map((mapping ?? []).map((m) => [m.token, m.originalIndex]));
    }

    const graded = gradeAnswer(q, cleanSub, elapsedMs, meta.settings, orderMap);

    const inserted = this.store.insertAnswerIfAbsent({
      playerId: player.id,
      questionIndex: meta.questionIndex,
      submissionJson: JSON.stringify(cleanSub),
      answerDisplay: graded.answerDisplay,
      isCorrect: graded.isCorrect,
      points: graded.points,
      elapsedMs,
      submittedAt: now,
    });

    if (!inserted) {
      return { ok: false, code: 'already_answered', message: 'Bạn đã gửi câu trả lời cho câu này rồi.' };
    }

    // Score/streak are intentionally deferred until finalizeCurrentQuestion() on REVEAL/NEXT/FINISH
    // so students cannot use reconnect/pause snapshots as a pre-reveal answer oracle.
    // Avoid calling touch() per answer so 60-student bursts do not amplify SQLite row writes + setAlarm().
    const answeredCount = this.store.countAnswersForQuestion(meta.questionIndex);
    const totalPlayers = this.store.countActivePlayers();

    return {
      ok: true,
      answeredCount,
      totalPlayers,
      allAnswered: totalPlayers > 0 && answeredCount >= totalPlayers,
    };
  }

  private buildRevealedFromData(
    meta: StoredRoomMeta,
    q: QuizQuestion | null,
    answers: StoredAnswer[],
    totalPlayers: number,
  ): RevealedQuestion | null {
    if (meta.phase !== 'REVEAL' && meta.phase !== 'LEADERBOARD') return null;
    if (meta.questionIndex < 0 || !q) return null;

    const correctCount = answers.filter((a) => a.isCorrect === true).length;

    const stats: RevealedQuestion['stats'] = {
      answeredCount: answers.length,
      totalPlayers,
      correctCount,
    };

    const revealed: RevealedQuestion = {
      questionIndex: meta.questionIndex,
      type: q.type,
      ...(q.explanation ? { explanation: q.explanation } : {}),
      stats,
    };

    if (q.type === 'ABCD' || q.type === 'CHECK') {
      const opts = q.answers as ABCDAnswer[];
      const counts = new Array<number>(opts.length).fill(0);
      for (const a of answers) {
        try {
          const sub = JSON.parse(a.submissionJson) as AnswerSubmission;
          if (
            q.type === 'ABCD' &&
            sub.type === 'ABCD' &&
            Number.isInteger(sub.choice) &&
            sub.choice >= 0 &&
            sub.choice < counts.length
          ) {
            counts[sub.choice]! += 1;
          } else if (q.type === 'CHECK' && sub.type === 'CHECK' && Array.isArray(sub.choices)) {
            for (const c of new Set(sub.choices)) {
              if (Number.isInteger(c) && c >= 0 && c < counts.length) counts[c]! += 1;
            }
          }
        } catch {
          // ignore corrupted row
        }
      }
      stats.optionCounts = counts;
      revealed.correctIndices = opts.flatMap((o, idx) => (o.right === true ? [idx] : []));
    } else if (q.type === 'VOTING') {
      const opts = q.answers as VotingAnswer[];
      const counts = new Array<number>(opts.length).fill(0);
      for (const a of answers) {
        try {
          const sub = JSON.parse(a.submissionJson) as AnswerSubmission;
          if (
            sub.type === 'VOTING' &&
            Number.isInteger(sub.choice) &&
            sub.choice >= 0 &&
            sub.choice < counts.length
          ) {
            counts[sub.choice]! += 1;
          }
        } catch {
          // ignore
        }
      }
      stats.optionCounts = counts;
    } else if (q.type === 'TEXT') {
      const accepted = q.answers as TextAnswer[];
      revealed.acceptedTexts = accepted.map((a) => a.answer);
      const tally = new Map<string, number>();
      for (const a of answers) {
        const key = a.answerDisplay.slice(0, 60);
        tally.set(key, (tally.get(key) ?? 0) + 1);
      }
      stats.topTextAnswers = Array.from(tally.entries())
        .map(([text, count]) => ({ text, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);
    } else if (q.type === 'ORDER') {
      const items = q.answers as OrderAnswer[];
      revealed.correctOrder = items.map((i) => i.answer);
    }

    return revealed;
  }

  buildRevealed(meta: StoredRoomMeta): RevealedQuestion | null {
    if (meta.phase !== 'REVEAL' && meta.phase !== 'LEADERBOARD') return null;
    if (meta.questionIndex < 0) return null;
    const q = this.store.getQuestion(meta.questionIndex);
    if (!q) return null;
    const activePlayers = this.store.listActivePlayers();
    const activeIds = new Set(activePlayers.map((p) => p.id));
    const answers = this.store
      .getAnswersForQuestion(meta.questionIndex)
      .filter((a) => activeIds.has(a.playerId));
    return this.buildRevealedFromData(meta, q, answers, activePlayers.length);
  }

  /**
   * Computes all shared state ONCE (O(N)) for broadcasting to host + up to 60 players.
   * Eliminates O(N^2) SQLite scans and redundant JSON parses on every phase transition.
   */
  buildBroadcastBundle(connectedPlayerIds: Set<string>): BroadcastBundle | null {
    const meta = this.store.getMeta();
    if (!meta) return null;

    const totalQuestions = this.store.getQuestionCount();
    const needsQuestion =
      meta.questionIndex >= 0 &&
      (meta.phase === 'QUESTION' || meta.phase === 'REVEAL' || meta.phase === 'LEADERBOARD');
    const q = needsQuestion ? this.store.getQuestion(meta.questionIndex) : null;
    const hasMedia =
      q && meta.phase === 'QUESTION' ? this.store.hasQuestionMedia(meta.questionIndex) : false;
    const orderMapping = meta.phase === 'QUESTION' ? parseOrderMapping(meta.orderTokensJson) : null;

    const sortedPlayers = this.store
      .listActivePlayers()
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.joinedAt - b.joinedAt);

    const playerById = new Map<string, StoredPlayer>();
    const rankById = new Map<string, number>();
    sortedPlayers.forEach((p, i) => {
      playerById.set(p.id, p);
      rankById.set(p.id, i + 1);
    });

    const isRevealed = meta.phase === 'REVEAL' || meta.phase === 'LEADERBOARD';
    const needsAnswersList =
      meta.questionIndex >= 0 && (meta.phase === 'QUESTION' || isRevealed);
    const answersForQuestion = needsAnswersList
      ? this.store
          .getAnswersForQuestion(meta.questionIndex)
          .filter((a) => playerById.has(a.playerId))
      : [];
    const answerByPlayer = new Map<string, StoredAnswer>();
    for (const a of answersForQuestion) {
      answerByPlayer.set(a.playerId, a);
    }

    const imageUrl = this.resolveQuestionImageUrl(meta, hasMedia);
    const currentQuestion =
      q && (meta.phase === 'QUESTION' || meta.phase === 'REVEAL')
        ? buildPublicQuestion(
            q,
            meta.questionIndex,
            totalQuestions,
            meta.settings.showAnswersOnPhone,
            orderMapping,
            imageUrl,
          )
        : null;

    const revealed = isRevealed
      ? this.buildRevealedFromData(meta, q, answersForQuestion, sortedPlayers.length)
      : null;

    const topPlayers =
      meta.phase === 'LEADERBOARD' || meta.phase === 'FINISHED'
        ? sortedPlayers.slice(0, 5).map((p, i) => ({ name: p.name, score: p.score, rank: i + 1 }))
        : [];

    const hostPlayers: PlayerSummary[] = sortedPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      correctCount: p.correctCount,
      streak: p.streak,
      connected: connectedPlayerIds.has(p.id),
      lastPoints: p.lastQuestionIdx === meta.questionIndex ? p.lastPoints : 0,
      lastCorrect: p.lastQuestionIdx === meta.questionIndex ? p.lastCorrect : null,
    }));

    const hostSnapshot: RoomSnapshotForHost = {
      role: 'host',
      pin: meta.pin,
      title: meta.title,
      phase: meta.phase,
      locked: meta.locked,
      settings: meta.settings,
      questionIndex: meta.questionIndex,
      totalQuestions,
      questionStartedAt: meta.questionStartedAt,
      questionEndsAt: meta.questionEndsAt,
      pausedRemainingMs: meta.pausedRemainingMs,
      currentQuestion,
      revealed,
      answeredCount: answersForQuestion.length,
      players: hostPlayers,
      expiresAt: meta.expiresAt,
    };

    return {
      hostSnapshot,
      getPlayerSnapshot: (playerId: string): RoomSnapshotForPlayer | null => {
        const me = playerById.get(playerId);
        if (!me) return null;
        const rank = rankById.get(playerId) ?? 0;
        const myAns = answerByPlayer.get(playerId) ?? null;

        return {
          role: 'player',
          pin: meta.pin,
          title: meta.title,
          phase: meta.phase,
          locked: meta.locked,
          playerId: me.id,
          playerName: me.name,
          score: me.score,
          rank,
          totalPlayers: sortedPlayers.length,
          streak: me.streak,
          questionIndex: meta.questionIndex,
          totalQuestions,
          questionEndsAt: meta.questionEndsAt,
          pausedRemainingMs: meta.pausedRemainingMs,
          currentQuestion,
          hasAnswered: Boolean(myAns),
          myLastResult: isRevealed
            ? {
                isCorrect: myAns ? myAns.isCorrect : q?.type === 'VOTING' ? null : false,
                points: myAns ? myAns.points : 0,
                totalScore: me.score,
                rank,
              }
            : null,
          revealed,
          topPlayers,
        };
      },
    };
  }

  getHostSnapshot(connectedPlayerIds: Set<string>): RoomSnapshotForHost | null {
    const meta = this.store.getMeta();
    if (!meta) return null;
    const totalQuestions = this.store.getQuestionCount();
    const isRevealed = meta.phase === 'REVEAL' || meta.phase === 'LEADERBOARD';
    const q =
      meta.questionIndex >= 0 && (meta.phase === 'QUESTION' || isRevealed)
        ? this.store.getQuestion(meta.questionIndex)
        : null;
    const hasMedia =
      q && meta.phase === 'QUESTION' ? this.store.hasQuestionMedia(meta.questionIndex) : false;
    const orderMapping = meta.phase === 'QUESTION' ? parseOrderMapping(meta.orderTokensJson) : null;

    const sortedPlayers = this.store
      .listActivePlayers()
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.joinedAt - b.joinedAt);

    const players: PlayerSummary[] = sortedPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      correctCount: p.correctCount,
      streak: p.streak,
      connected: connectedPlayerIds.has(p.id),
      lastPoints: p.lastQuestionIdx === meta.questionIndex ? p.lastPoints : 0,
      lastCorrect: p.lastQuestionIdx === meta.questionIndex ? p.lastCorrect : null,
    }));

    const activeIds = new Set(sortedPlayers.map((p) => p.id));
    const answers =
      isRevealed && meta.questionIndex >= 0
        ? this.store
            .getAnswersForQuestion(meta.questionIndex)
            .filter((a) => activeIds.has(a.playerId))
        : null;
    const answeredCount =
      meta.questionIndex < 0
        ? 0
        : answers
          ? answers.length
          : this.store.countAnswersForQuestion(meta.questionIndex);

    return {
      role: 'host',
      pin: meta.pin,
      title: meta.title,
      phase: meta.phase,
      locked: meta.locked,
      settings: meta.settings,
      questionIndex: meta.questionIndex,
      totalQuestions,
      questionStartedAt: meta.questionStartedAt,
      questionEndsAt: meta.questionEndsAt,
      pausedRemainingMs: meta.pausedRemainingMs,
      currentQuestion:
        q && (meta.phase === 'QUESTION' || meta.phase === 'REVEAL')
          ? buildPublicQuestion(
              q,
              meta.questionIndex,
              totalQuestions,
              meta.settings.showAnswersOnPhone,
              orderMapping,
              this.resolveQuestionImageUrl(meta, hasMedia),
            )
          : null,
      revealed: isRevealed ? this.buildRevealedFromData(meta, q, answers ?? [], sortedPlayers.length) : null,
      answeredCount,
      players,
      expiresAt: meta.expiresAt,
    };
  }

  getPlayerSnapshot(playerId: string): RoomSnapshotForPlayer | null {
    const meta = this.store.getMeta();
    if (!meta) return null;
    const me = this.store.getPlayer(playerId);
    if (!me || me.kicked) return null;

    const sorted = this.store
      .listActivePlayers()
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.joinedAt - b.joinedAt);
    const rank = sorted.findIndex((p) => p.id === me.id) + 1;
    const totalQuestions = this.store.getQuestionCount();
    const isRevealed = meta.phase === 'REVEAL' || meta.phase === 'LEADERBOARD';
    const q =
      meta.questionIndex >= 0 && (meta.phase === 'QUESTION' || isRevealed)
        ? this.store.getQuestion(meta.questionIndex)
        : null;
    const hasMedia =
      q && meta.phase === 'QUESTION' ? this.store.hasQuestionMedia(meta.questionIndex) : false;
    const orderMapping = meta.phase === 'QUESTION' ? parseOrderMapping(meta.orderTokensJson) : null;
    const myAns =
      meta.questionIndex >= 0 ? this.store.getPlayerAnswer(me.id, meta.questionIndex) : null;

    return {
      role: 'player',
      pin: meta.pin,
      title: meta.title,
      phase: meta.phase,
      locked: meta.locked,
      playerId: me.id,
      playerName: me.name,
      score: me.score,
      rank,
      totalPlayers: sorted.length,
      streak: me.streak,
      questionIndex: meta.questionIndex,
      totalQuestions,
      questionEndsAt: meta.questionEndsAt,
      pausedRemainingMs: meta.pausedRemainingMs,
      currentQuestion:
        q && (meta.phase === 'QUESTION' || meta.phase === 'REVEAL')
          ? buildPublicQuestion(
              q,
              meta.questionIndex,
              totalQuestions,
              meta.settings.showAnswersOnPhone,
              orderMapping,
              this.resolveQuestionImageUrl(meta, hasMedia),
            )
          : null,
      hasAnswered: Boolean(myAns),
      myLastResult: isRevealed
        ? {
            isCorrect: myAns ? myAns.isCorrect : q?.type === 'VOTING' ? null : false,
            points: myAns ? myAns.points : 0,
            totalScore: me.score,
            rank,
          }
        : null,
      revealed: isRevealed ? this.buildRevealed(meta) : null,
      topPlayers:
        meta.phase === 'LEADERBOARD' || meta.phase === 'FINISHED'
          ? sorted.slice(0, 5).map((p, i) => ({ name: p.name, score: p.score, rank: i + 1 }))
          : [],
    };
  }

  buildExportPayload(): RoomExportPayload | null {
    const meta = this.store.getMeta();
    if (!meta) return null;
    const playersList = this.store.listActivePlayers();
    const nameById = new Map(playersList.map((p) => [p.id, p.name]));

    const answers: RoomExportAnswer[] = this.store
      .getAllAnswers()
      .filter((a) => nameById.has(a.playerId))
      .map((a) => ({
        playerId: a.playerId,
        playerName: nameById.get(a.playerId)!,
        questionIndex: a.questionIndex,
        answerDisplay: a.answerDisplay,
        isCorrect: a.isCorrect,
        points: a.points,
        elapsedMs: a.elapsedMs,
      }));

    return {
      title: meta.title,
      pin: meta.pin,
      exportedAt: new Date().toISOString(),
      questionCount: this.store.getQuestionCount(),
      questions: this.store.getAllQuestionsMeta(),
      players: playersList
        .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount)
        .map((p) => ({
          id: p.id,
          name: p.name,
          score: p.score,
          correctCount: p.correctCount,
          streak: p.streak,
          connected: false,
          lastPoints: p.lastPoints,
          lastCorrect: p.lastCorrect,
        })),
      answers,
    };
  }

  async wipeRoom(): Promise<void> {
    await this.store.wipeAll();
  }

  async handleAlarm(now = Date.now()): Promise<boolean> {
    const meta = this.store.getMeta();
    if (!meta || meta.expiresAt <= now) {
      await this.store.wipeAll();
      return true;
    }
    await this.store.scheduleAlarm(meta.expiresAt);
    return false;
  }

  private applyTouchFields(meta: StoredRoomMeta, now: number): void {
    meta.lastActivityAt = now;
    const hardCap = meta.createdAt + LIMITS.MAX_ROOM_LIFETIME_MS;
    meta.expiresAt = Math.min(now + LIMITS.ROOM_IDLE_TTL_MS, hardCap);
  }

  private async touch(meta: StoredRoomMeta, now: number): Promise<void> {
    this.applyTouchFields(meta, now);
    this.store.saveMeta(meta);
    await this.store.scheduleAlarm(meta.expiresAt);
  }
}
