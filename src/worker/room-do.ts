// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
//
// SQLite-backed Cloudflare Durable Object (Workers Free compatible)
// using WebSocket Hibernation API and automatic zero-retention deleteAll().

import { DurableObject } from 'cloudflare:workers';
import {
  LIMITS,
  type HostCommand,
  type PlayerCommand,
  type QuizQuestion,
  type RoomSettings,
  type ServerMessage,
} from '../shared/types';
import {
  QuizRoomEngine,
  type RoomStorageAdapter,
  type StoredAnswer,
  type StoredPlayer,
  type StoredQuestionMedia,
  type StoredRoomMeta,
} from './room-engine';
import { buildSecurityHeaders, logEvent } from './security';

interface SocketAttachment {
  authed: boolean;
  role: 'host' | 'player' | null;
  playerId: string | null;
}

type AuthFrame =
  | { type: 'auth'; role: 'host'; token: string }
  | { type: 'auth'; role: 'player'; playerId: string; token: string };

class SqliteRoomStore implements RoomStorageAdapter {
  private schemaReady = false;

  constructor(private readonly ctx: DurableObjectState) {}

  ensureSchema(): void {
    if (this.schemaReady) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        pin TEXT NOT NULL,
        title TEXT NOT NULL,
        host_token_hash TEXT NOT NULL,
        settings_json TEXT NOT NULL,
        phase TEXT NOT NULL,
        locked INTEGER NOT NULL,
        question_index INTEGER NOT NULL,
        question_started_at INTEGER,
        question_ends_at INTEGER,
        paused_remaining_ms INTEGER,
        created_at INTEGER NOT NULL,
        last_activity_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        order_tokens_json TEXT,
        scored_question_index INTEGER NOT NULL DEFAULT -1,
        media_nonce TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS room_questions (
        idx INTEGER PRIMARY KEY,
        q_type TEXT NOT NULL,
        question_text TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS room_question_media (
        idx INTEGER PRIMARY KEY,
        mime TEXT NOT NULL,
        bytes BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS room_players (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        score INTEGER NOT NULL,
        correct_count INTEGER NOT NULL,
        streak INTEGER NOT NULL,
        last_points INTEGER NOT NULL,
        last_correct INTEGER,
        last_question_idx INTEGER NOT NULL,
        kicked INTEGER NOT NULL,
        joined_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS room_answers (
        player_id TEXT NOT NULL,
        question_index INTEGER NOT NULL,
        submission_json TEXT NOT NULL,
        answer_display TEXT NOT NULL,
        is_correct INTEGER,
        points INTEGER NOT NULL,
        elapsed_ms INTEGER NOT NULL,
        submitted_at INTEGER NOT NULL,
        PRIMARY KEY (player_id, question_index)
      );
      CREATE INDEX IF NOT EXISTS idx_answers_q ON room_answers(question_index);
    `);

    // Rolling-deploy compatibility for pre-existing live rooms lacking media_nonce
    const cols = this.ctx.storage.sql
      .exec<{ name: string }>('PRAGMA table_info(room_meta)')
      .toArray();
    if (!cols.some((c) => c.name === 'media_nonce')) {
      this.ctx.storage.sql.exec("ALTER TABLE room_meta ADD COLUMN media_nonce TEXT NOT NULL DEFAULT ''");
    }
    this.schemaReady = true;
  }

  private hasTable(tableName: string): boolean {
    if (this.ctx.storage.sql.databaseSize === 0) return false;
    const rows = this.ctx.storage.sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        tableName,
      )
      .toArray();
    return rows.length > 0;
  }

  private hasMetaTable(): boolean {
    return this.hasTable('room_meta');
  }

  runInTransaction<T>(fn: () => T): T {
    this.ensureSchema();
    return this.ctx.storage.transactionSync(fn);
  }

  getMeta(): StoredRoomMeta | null {
    // CRITICAL: Read-only check so unknown PIN probes never create SQLite tables or rows
    if (!this.hasMetaTable()) return null;
    const rows = this.ctx.storage.sql
      .exec<{
        pin: string;
        title: string;
        host_token_hash: string;
        settings_json: string;
        phase: StoredRoomMeta['phase'];
        locked: number;
        question_index: number;
        question_started_at: number | null;
        question_ends_at: number | null;
        paused_remaining_ms: number | null;
        created_at: number;
        last_activity_at: number;
        expires_at: number;
        order_tokens_json: string | null;
        scored_question_index: number;
        media_nonce?: string;
      }>('SELECT * FROM room_meta WHERE id = 1')
      .toArray();
    const r = rows[0];
    if (!r) return null;
    return {
      pin: r.pin,
      title: r.title,
      hostTokenHash: r.host_token_hash,
      settings: JSON.parse(r.settings_json) as RoomSettings,
      phase: r.phase,
      locked: r.locked === 1,
      questionIndex: r.question_index,
      questionStartedAt: r.question_started_at,
      questionEndsAt: r.question_ends_at,
      pausedRemainingMs: r.paused_remaining_ms,
      createdAt: r.created_at,
      lastActivityAt: r.last_activity_at,
      expiresAt: r.expires_at,
      orderTokensJson: r.order_tokens_json,
      scoredQuestionIndex: typeof r.scored_question_index === 'number' ? r.scored_question_index : -1,
      mediaNonce: typeof r.media_nonce === 'string' ? r.media_nonce : '',
    };
  }

  saveMeta(meta: StoredRoomMeta): void {
    this.ensureSchema();
    this.ctx.storage.sql.exec(
      `INSERT INTO room_meta (
        id, pin, title, host_token_hash, settings_json, phase, locked,
        question_index, question_started_at, question_ends_at, paused_remaining_ms,
        created_at, last_activity_at, expires_at, order_tokens_json, scored_question_index, media_nonce
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        pin = excluded.pin,
        title = excluded.title,
        host_token_hash = excluded.host_token_hash,
        settings_json = excluded.settings_json,
        phase = excluded.phase,
        locked = excluded.locked,
        question_index = excluded.question_index,
        question_started_at = excluded.question_started_at,
        question_ends_at = excluded.question_ends_at,
        paused_remaining_ms = excluded.paused_remaining_ms,
        created_at = excluded.created_at,
        last_activity_at = excluded.last_activity_at,
        expires_at = excluded.expires_at,
        order_tokens_json = excluded.order_tokens_json,
        scored_question_index = excluded.scored_question_index,
        media_nonce = excluded.media_nonce`,
      meta.pin,
      meta.title,
      meta.hostTokenHash,
      JSON.stringify(meta.settings),
      meta.phase,
      meta.locked ? 1 : 0,
      meta.questionIndex,
      meta.questionStartedAt,
      meta.questionEndsAt,
      meta.pausedRemainingMs,
      meta.createdAt,
      meta.lastActivityAt,
      meta.expiresAt,
      meta.orderTokensJson,
      meta.scoredQuestionIndex,
      meta.mediaNonce,
    );
  }

  setQuestions(questions: QuizQuestion[], media?: Map<number, StoredQuestionMedia>): void {
    this.ensureSchema();
    this.ctx.storage.sql.exec('DELETE FROM room_questions');
    this.ctx.storage.sql.exec('DELETE FROM room_question_media');
    questions.forEach((q, idx) => {
      this.ctx.storage.sql.exec(
        'INSERT INTO room_questions (idx, q_type, question_text, payload_json) VALUES (?, ?, ?, ?)',
        idx,
        q.type,
        q.question,
        JSON.stringify(q),
      );
      const item = media?.get(idx);
      if (item) {
        this.ctx.storage.sql.exec(
          'INSERT INTO room_question_media (idx, mime, bytes) VALUES (?, ?, ?)',
          idx,
          item.mime,
          item.bytes,
        );
      }
    });
  }

  getQuestion(index: number): QuizQuestion | null {
    const rows = this.ctx.storage.sql
      .exec<{ payload_json: string }>('SELECT payload_json FROM room_questions WHERE idx = ?', index)
      .toArray();
    const row = rows[0];
    return row ? (JSON.parse(row.payload_json) as QuizQuestion) : null;
  }

  hasQuestionMedia(index: number): boolean {
    if (!this.hasTable('room_question_media')) return false;
    const rows = this.ctx.storage.sql
      .exec<{ idx: number }>('SELECT idx FROM room_question_media WHERE idx = ?', index)
      .toArray();
    return rows.length > 0;
  }

  getQuestionMedia(index: number): StoredQuestionMedia | null {
    if (!this.hasTable('room_question_media')) return null;
    const rows = this.ctx.storage.sql
      .exec<{ mime: string; bytes: ArrayBuffer }>(
        'SELECT mime, bytes FROM room_question_media WHERE idx = ?',
        index,
      )
      .toArray();
    const row = rows[0];
    if (!row) return null;
    return { mime: row.mime, bytes: new Uint8Array(row.bytes) };
  }

  getQuestionCount(): number {
    const row = this.ctx.storage.sql
      .exec<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM room_questions')
      .one();
    return Number(row.cnt);
  }

  getAllQuestionsMeta(): Array<{ index: number; type: QuizQuestion['type']; question: string }> {
    return this.ctx.storage.sql
      .exec<{ idx: number; q_type: QuizQuestion['type']; question_text: string }>(
        'SELECT idx, q_type, question_text FROM room_questions ORDER BY idx ASC',
      )
      .toArray()
      .map((r) => ({ index: r.idx, type: r.q_type, question: r.question_text }));
  }

  getPlayer(id: string): StoredPlayer | null {
    const rows = this.ctx.storage.sql
      .exec<{
        id: string;
        name: string;
        token_hash: string;
        score: number;
        correct_count: number;
        streak: number;
        last_points: number;
        last_correct: number | null;
        last_question_idx: number;
        kicked: number;
        joined_at: number;
      }>('SELECT * FROM room_players WHERE id = ?', id)
      .toArray();
    const r = rows[0];
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      tokenHash: r.token_hash,
      score: r.score,
      correctCount: r.correct_count,
      streak: r.streak,
      lastPoints: r.last_points,
      lastCorrect: r.last_correct === null ? null : r.last_correct === 1,
      lastQuestionIdx: r.last_question_idx,
      kicked: r.kicked === 1,
      joinedAt: r.joined_at,
    };
  }

  listActivePlayers(): StoredPlayer[] {
    return this.ctx.storage.sql
      .exec<{
        id: string;
        name: string;
        token_hash: string;
        score: number;
        correct_count: number;
        streak: number;
        last_points: number;
        last_correct: number | null;
        last_question_idx: number;
        kicked: number;
        joined_at: number;
      }>('SELECT * FROM room_players WHERE kicked = 0')
      .toArray()
      .map((r) => ({
        id: r.id,
        name: r.name,
        tokenHash: r.token_hash,
        score: r.score,
        correctCount: r.correct_count,
        streak: r.streak,
        lastPoints: r.last_points,
        lastCorrect: r.last_correct === null ? null : r.last_correct === 1,
        lastQuestionIdx: r.last_question_idx,
        kicked: false,
        joinedAt: r.joined_at,
      }));
  }

  countActivePlayers(): number {
    const row = this.ctx.storage.sql
      .exec<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM room_players WHERE kicked = 0')
      .one();
    return Number(row.cnt);
  }

  upsertPlayer(p: StoredPlayer): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO room_players (
        id, name, token_hash, score, correct_count, streak,
        last_points, last_correct, last_question_idx, kicked, joined_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        token_hash = excluded.token_hash,
        score = excluded.score,
        correct_count = excluded.correct_count,
        streak = excluded.streak,
        last_points = excluded.last_points,
        last_correct = excluded.last_correct,
        last_question_idx = excluded.last_question_idx,
        kicked = excluded.kicked`,
      p.id,
      p.name,
      p.tokenHash,
      p.score,
      p.correctCount,
      p.streak,
      p.lastPoints,
      p.lastCorrect === null ? null : p.lastCorrect ? 1 : 0,
      p.lastQuestionIdx,
      p.kicked ? 1 : 0,
      p.joinedAt,
    );
  }

  insertAnswerIfAbsent(a: StoredAnswer): boolean {
    const cursor = this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO room_answers (
        player_id, question_index, submission_json, answer_display,
        is_correct, points, elapsed_ms, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      a.playerId,
      a.questionIndex,
      a.submissionJson,
      a.answerDisplay,
      a.isCorrect === null ? null : a.isCorrect ? 1 : 0,
      a.points,
      a.elapsedMs,
      a.submittedAt,
    );
    return cursor.rowsWritten > 0;
  }

  countAnswersForQuestion(questionIndex: number): number {
    const row = this.ctx.storage.sql
      .exec<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt
         FROM room_answers a
         INNER JOIN room_players p ON p.id = a.player_id
         WHERE a.question_index = ? AND p.kicked = 0`,
        questionIndex,
      )
      .one();
    return Number(row.cnt);
  }

  getAnswersForQuestion(questionIndex: number): StoredAnswer[] {
    return this.ctx.storage.sql
      .exec<{
        player_id: string;
        question_index: number;
        submission_json: string;
        answer_display: string;
        is_correct: number | null;
        points: number;
        elapsed_ms: number;
        submitted_at: number;
      }>(
        `SELECT a.player_id, a.question_index, a.submission_json, a.answer_display,
                a.is_correct, a.points, a.elapsed_ms, a.submitted_at
         FROM room_answers a
         INNER JOIN room_players p ON p.id = a.player_id
         WHERE a.question_index = ? AND p.kicked = 0`,
        questionIndex,
      )
      .toArray()
      .map((r) => ({
        playerId: r.player_id,
        questionIndex: r.question_index,
        submissionJson: r.submission_json,
        answerDisplay: r.answer_display,
        isCorrect: r.is_correct === null ? null : r.is_correct === 1,
        points: r.points,
        elapsedMs: r.elapsed_ms,
        submittedAt: r.submitted_at,
      }));
  }

  getPlayerAnswer(playerId: string, questionIndex: number): StoredAnswer | null {
    const rows = this.ctx.storage.sql
      .exec<{
        player_id: string;
        question_index: number;
        submission_json: string;
        answer_display: string;
        is_correct: number | null;
        points: number;
        elapsed_ms: number;
        submitted_at: number;
      }>(
        'SELECT * FROM room_answers WHERE player_id = ? AND question_index = ?',
        playerId,
        questionIndex,
      )
      .toArray();
    const r = rows[0];
    if (!r) return null;
    return {
      playerId: r.player_id,
      questionIndex: r.question_index,
      submissionJson: r.submission_json,
      answerDisplay: r.answer_display,
      isCorrect: r.is_correct === null ? null : r.is_correct === 1,
      points: r.points,
      elapsedMs: r.elapsed_ms,
      submittedAt: r.submitted_at,
    };
  }

  getAllAnswers(): StoredAnswer[] {
    return this.ctx.storage.sql
      .exec<{
        player_id: string;
        question_index: number;
        submission_json: string;
        answer_display: string;
        is_correct: number | null;
        points: number;
        elapsed_ms: number;
        submitted_at: number;
      }>('SELECT * FROM room_answers ORDER BY question_index ASC, submitted_at ASC')
      .toArray()
      .map((r) => ({
        playerId: r.player_id,
        questionIndex: r.question_index,
        submissionJson: r.submission_json,
        answerDisplay: r.answer_display,
        isCorrect: r.is_correct === null ? null : r.is_correct === 1,
        points: r.points,
        elapsedMs: r.elapsed_ms,
        submittedAt: r.submitted_at,
      }));
  }

  async wipeAll(): Promise<void> {
    this.schemaReady = false;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async scheduleAlarm(timestampMs: number): Promise<void> {
    await this.ctx.storage.setAlarm(timestampMs);
  }
}

export class QuizRoomDO extends DurableObject<Env> {
  private readonly store: SqliteRoomStore;
  private readonly engine: QuizRoomEngine;
  private wiped = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SqliteRoomStore(ctx);
    this.engine = new QuizRoomEngine(this.store);

    // Handle lightweight heartbeat pings at the edge without waking the hibernated DO.
    // Do NOT create SQLite tables in constructor so probing random PINs writes 0 bytes!
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async initRoom(params: {
    pin: string;
    title: string;
    questions: QuizQuestion[];
    settings: RoomSettings;
  }) {
    this.wiped = false;
    const res = await this.engine.initRoom(params);
    if (res.ok) {
      logEvent('room_created', { questionCount: params.questions.length });
    }
    return res;
  }

  async getPublicStatus() {
    return this.engine.getPublicStatus();
  }

  async joinPlayer(params: {
    name: string;
    reconnectPlayerId?: string;
    reconnectToken?: string;
  }) {
    const res = await this.engine.joinPlayer(params);
    if (res.ok) {
      this.broadcastHostState();
    }
    return res;
  }

  async getQuestionMedia(
    questionIndex: number,
    mediaKey: string,
  ): Promise<{ ok: true; mime: string; bytes: Uint8Array } | { ok: false }> {
    const media = this.engine.getActiveQuestionMedia(questionIndex, mediaKey);
    if (!media) return { ok: false };
    return { ok: true, mime: media.mime, bytes: media.bytes };
  }

  async closeAndWipe(
    hostToken: string,
  ): Promise<{ ok: true; alreadyClosed: boolean } | { ok: false; code: string; message: string }> {
    const meta = this.store.getMeta();
    if (!meta) {
      return { ok: true, alreadyClosed: true };
    }
    if (meta.expiresAt <= Date.now()) {
      this.wiped = true;
      try {
        await this.engine.wipeRoom();
      } catch (err) {
        this.wiped = false;
        throw err;
      }
      this.closeAllSockets('Phòng chơi đã hết hạn và được xóa sạch dữ liệu.');
      logEvent('room_auto_wiped', { reason: 'expired_on_close' });
      return { ok: true, alreadyClosed: true };
    }

    const valid = await this.engine.verifyHostToken(hostToken);
    if (!valid) {
      return {
        ok: false,
        code: 'unauthorized',
        message: 'Phiên điều khiển giáo viên không hợp lệ.',
      };
    }

    // Set wiped BEFORE deleteAll() so webSocketClose never recreates SQLite tables,
    // and await wipeRoom() BEFORE confirming closure to sockets and HTTP caller.
    this.wiped = true;
    try {
      await this.engine.wipeRoom();
    } catch (err) {
      this.wiped = false;
      throw err;
    }
    this.closeAllSockets('Giáo viên đã đóng phòng. Toàn bộ dữ liệu phiên chơi đã được xóa sạch.');
    logEvent('room_closed_and_wiped', { reason: 'host_http_action' });
    return { ok: true, alreadyClosed: false };
  }

  override async fetch(request: Request): Promise<Response> {
    // WebSocket room endpoints are permanently non-indexable regardless of ROBOTS_NOINDEX
    const secHeaders = buildSecurityHeaders(true, false);
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Yêu cầu nâng cấp WebSocket.', { status: 426, headers: secHeaders });
    }
    const status = this.engine.getPublicStatus();
    if (!status.exists) {
      return new Response('Phòng không tồn tại hoặc đã tự xóa.', { status: 404, headers: secHeaders });
    }

    const sockets = this.ctx.getWebSockets();
    if (sockets.length >= LIMITS.MAX_TOTAL_WS_PER_ROOM) {
      return new Response('Phòng đang đầy kết nối.', { status: 503, headers: secHeaders });
    }
    let unauthCount = 0;
    for (const s of sockets) {
      const a = s.deserializeAttachment() as SocketAttachment | null;
      if (!a?.authed) unauthCount++;
    }
    if (unauthCount >= LIMITS.MAX_UNAUTH_WS_PER_ROOM) {
      return new Response('Quá nhiều kết nối chờ xác thực.', { status: 503, headers: secHeaders });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    const initial: SocketAttachment = { authed: false, role: null, playerId: null };
    server.serializeAttachment(initial);

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = (ws.deserializeAttachment() as SocketAttachment | null) ?? {
      authed: false,
      role: null,
      playerId: null,
    };

    // Enforce frame size cap BEFORE decoding ArrayBuffer to prevent DoS allocations
    const byteLen = typeof message === 'string' ? message.length : message.byteLength;
    if (byteLen > LIMITS.MAX_WS_MESSAGE_BYTES) {
      if (!att.authed) {
        try {
          ws.close(4401, 'Unauthorized');
        } catch {
          // ignore
        }
        return;
      }
      this.sendSafe(ws, { type: 'error', code: 'msg_too_large', message: 'Tin nhắn quá lớn.' });
      return;
    }

    const rawStr =
      typeof message === 'string'
        ? message
        : new TextDecoder('utf-8', { fatal: false, ignoreBOM: false }).decode(message);

    if (rawStr.length > LIMITS.MAX_WS_MESSAGE_BYTES) {
      if (!att.authed) {
        try {
          ws.close(4401, 'Unauthorized');
        } catch {
          // ignore
        }
        return;
      }
      this.sendSafe(ws, { type: 'error', code: 'msg_too_large', message: 'Tin nhắn quá lớn.' });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawStr);
    } catch {
      if (!att.authed) {
        try {
          ws.close(4401, 'Unauthorized');
        } catch {
          // ignore
        }
        return;
      }
      this.sendSafe(ws, { type: 'error', code: 'bad_json', message: 'Dữ liệu không hợp lệ.' });
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      if (!att.authed) {
        try {
          ws.close(4401, 'Unauthorized');
        } catch {
          // ignore
        }
      }
      return;
    }

    // First frame MUST authenticate via token (keeps secrets out of URL query strings)
    if (!att.authed) {
      const frame = parsed as Partial<AuthFrame>;
      if (frame.type !== 'auth' || typeof frame.token !== 'string') {
        ws.close(4401, 'Unauthorized');
        return;
      }
      if (frame.role === 'host') {
        const ok = await this.engine.verifyHostToken(frame.token);
        if (!ok) {
          ws.close(4401, 'Invalid host token');
          return;
        }
        ws.serializeAttachment({ authed: true, role: 'host', playerId: null } satisfies SocketAttachment);
        this.sendHostState(ws);
        return;
      }
      if (frame.role === 'player' && typeof frame.playerId === 'string') {
        const player = await this.engine.verifyPlayerToken(frame.playerId, frame.token);
        if (!player) {
          ws.close(4401, 'Invalid player token');
          return;
        }
        // Close stale duplicate socket for same player on reconnect
        for (const other of this.ctx.getWebSockets()) {
          if (other === ws) continue;
          const oAtt = other.deserializeAttachment() as SocketAttachment | null;
          if (oAtt?.authed && oAtt.role === 'player' && oAtt.playerId === player.id) {
            try {
              other.close(4000, 'Replaced by new connection');
            } catch {
              // ignore
            }
          }
        }
        ws.serializeAttachment({
          authed: true,
          role: 'player',
          playerId: player.id,
        } satisfies SocketAttachment);
        this.sendPlayerState(ws, player.id);
        this.broadcastHostState();
        return;
      }
      ws.close(4401, 'Invalid auth role');
      return;
    }

    try {
      if (att.role === 'host') {
        await this.handleHostCommand(ws, parsed as HostCommand);
        return;
      }

      if (att.role === 'player' && att.playerId) {
        await this.handlePlayerCommand(ws, att.playerId, parsed as PlayerCommand);
      }
    } catch {
      this.sendSafe(ws, {
        type: 'error',
        code: 'command_error',
        message: 'Không thể xử lý yêu cầu lúc này.',
      });
    }
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    if (this.wiped) return;
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (att?.authed && att.role === 'player') {
      this.broadcastHostState();
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'Socket error');
    } catch {
      // ignore
    }
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    const meta = this.store.getMeta();
    if (!meta || meta.expiresAt <= now) {
      // Guard webSocketClose via wiped flag, wipe storage FIRST, then notify/close sockets
      this.wiped = true;
      try {
        await this.engine.wipeRoom();
      } catch (err) {
        this.wiped = false;
        throw err;
      }
      this.closeAllSockets('Phòng chơi đã tự động xóa sạch dữ liệu sau thời gian không hoạt động.');
      logEvent('room_auto_wiped', { reason: 'idle_ttl' });
      return;
    }
    await this.store.scheduleAlarm(meta.expiresAt);
  }

  private async handleHostCommand(ws: WebSocket, cmd: HostCommand): Promise<void> {
    switch (cmd.type) {
      case 'start_game':
      case 'next_question': {
        const res = await this.engine.startOrNextQuestion();
        if (!res.ok) {
          this.sendSafe(ws, {
            type: 'error',
            code: 'transition_failed',
            message: res.message ?? 'Không thể chuyển câu hỏi.',
          });
          return;
        }
        this.broadcastAllStates();
        return;
      }
      case 'reveal_answer': {
        if (await this.engine.revealAnswer()) {
          this.broadcastAllStates();
        }
        return;
      }
      case 'show_leaderboard': {
        if (await this.engine.showLeaderboard()) {
          this.broadcastAllStates();
        }
        return;
      }
      case 'toggle_pause': {
        if (await this.engine.togglePause()) {
          this.broadcastAllStates();
        }
        return;
      }
      case 'toggle_lock': {
        if (await this.engine.toggleLock(Boolean(cmd.locked))) {
          this.broadcastAllStates();
        }
        return;
      }
      case 'kick_player': {
        if (typeof cmd.playerId !== 'string') return;
        const kicked = await this.engine.kickPlayer(cmd.playerId);
        if (kicked) {
          for (const s of this.ctx.getWebSockets()) {
            const sAtt = s.deserializeAttachment() as SocketAttachment | null;
            if (sAtt?.role === 'player' && sAtt.playerId === cmd.playerId) {
              this.sendSafe(s, {
                type: 'kicked',
                reason: 'Giáo viên đã mời bạn rời khỏi phòng.',
              });
              try {
                s.close(4403, 'Kicked');
              } catch {
                // ignore
              }
            }
          }
          const status = this.engine.getPublicStatus();
          if (
            status?.exists &&
            (status.phase === 'REVEAL' || status.phase === 'LEADERBOARD' || status.phase === 'FINISHED')
          ) {
            this.broadcastAllStates();
          } else {
            this.broadcastHostState();
          }
        }
        return;
      }
      case 'finish_game': {
        if (await this.engine.finishGame()) {
          this.broadcastAllStates();
        }
        return;
      }
      case 'request_export': {
        const payload = this.engine.buildExportPayload();
        if (payload) {
          this.sendSafe(ws, { type: 'export_data', payload });
        }
        return;
      }
      case 'close_room': {
        // Set wiped flag first (guards webSocketClose), await wipeRoom() BEFORE notifying clients
        this.wiped = true;
        try {
          await this.engine.wipeRoom();
        } catch {
          this.wiped = false;
          this.sendSafe(ws, {
            type: 'error',
            code: 'wipe_failed',
            message: 'Chưa thể xóa dữ liệu phòng lúc này. Vui lòng thử lại.',
          });
          return;
        }
        this.closeAllSockets('Giáo viên đã đóng phòng. Toàn bộ dữ liệu phiên chơi đã được xóa sạch.');
        logEvent('room_closed_and_wiped', { reason: 'host_action' });
        return;
      }
    }
  }

  private async handlePlayerCommand(ws: WebSocket, playerId: string, cmd: PlayerCommand): Promise<void> {
    if (cmd.type !== 'submit_answer' || typeof cmd.questionIndex !== 'number' || !cmd.submission) {
      return;
    }
    const res = await this.engine.submitAnswer({
      playerId,
      questionIndex: cmd.questionIndex,
      submission: cmd.submission,
    });
    if (!res.ok) {
      this.sendSafe(ws, { type: 'error', code: res.code, message: res.message });
      return;
    }
    this.sendSafe(ws, { type: 'answer_ack', questionIndex: cmd.questionIndex, received: true });

    // Notify host progress cheaply without rebuilding/re-sending full image payloads!
    const progress: ServerMessage = {
      type: 'answer_progress',
      questionIndex: cmd.questionIndex,
      answeredCount: res.answeredCount,
      totalPlayers: res.totalPlayers,
    };
    for (const s of this.ctx.getWebSockets()) {
      const sAtt = s.deserializeAttachment() as SocketAttachment | null;
      if (sAtt?.authed && sAtt.role === 'host') {
        this.sendSafe(s, progress);
      }
    }
  }

  private getConnectedPlayerIds(): Set<string> {
    const ids = new Set<string>();
    for (const s of this.ctx.getWebSockets()) {
      const att = s.deserializeAttachment() as SocketAttachment | null;
      if (att?.authed && att.role === 'player' && att.playerId) {
        ids.add(att.playerId);
      }
    }
    return ids;
  }

  private sendHostState(ws: WebSocket): void {
    const snap = this.engine.getHostSnapshot(this.getConnectedPlayerIds());
    if (!snap) return;
    this.sendSafe(ws, { type: 'host_state', state: snap, serverNow: Date.now() });
  }

  private sendPlayerState(ws: WebSocket, playerId: string): void {
    const snap = this.engine.getPlayerSnapshot(playerId);
    if (!snap) return;
    this.sendSafe(ws, { type: 'player_state', state: snap, serverNow: Date.now() });
  }

  private broadcastHostState(): void {
    const snap = this.engine.getHostSnapshot(this.getConnectedPlayerIds());
    if (!snap) return;
    const msg: ServerMessage = { type: 'host_state', state: snap, serverNow: Date.now() };
    for (const s of this.ctx.getWebSockets()) {
      const att = s.deserializeAttachment() as SocketAttachment | null;
      if (att?.authed && att.role === 'host') {
        this.sendSafe(s, msg);
      }
    }
  }

  private broadcastAllStates(): void {
    const now = Date.now();
    const connected = this.getConnectedPlayerIds();
    const bundle = this.engine.buildBroadcastBundle(connected);
    if (!bundle) return;

    const hostFrame = JSON.stringify({
      type: 'host_state',
      state: bundle.hostSnapshot,
      serverNow: now,
    } satisfies ServerMessage);

    for (const s of this.ctx.getWebSockets()) {
      const att = s.deserializeAttachment() as SocketAttachment | null;
      if (!att?.authed) continue;
      if (att.role === 'host') {
        this.sendRawSafe(s, hostFrame);
      } else if (att.role === 'player' && att.playerId) {
        const pSnap = bundle.getPlayerSnapshot(att.playerId);
        if (pSnap) {
          this.sendSafe(s, { type: 'player_state', state: pSnap, serverNow: now });
        }
      }
    }
  }

  private closeAllSockets(reason: string): void {
    const raw = JSON.stringify({ type: 'room_closed', reason } satisfies ServerMessage);
    for (const s of this.ctx.getWebSockets()) {
      this.sendRawSafe(s, raw);
      try {
        s.close(1000, 'Room closed');
      } catch {
        // ignore
      }
    }
  }

  private sendRawSafe(ws: WebSocket, raw: string): void {
    try {
      ws.send(raw);
    } catch {
      // socket already closing
    }
  }

  private sendSafe(ws: WebSocket, msg: ServerMessage): void {
    this.sendRawSafe(ws, JSON.stringify(msg));
  }
}
