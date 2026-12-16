// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import readXlsxFileNode from 'read-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import { unzipSync, strFromU8 } from 'fflate';
import manifestRaw from '../public/site.webmanifest?raw';
import { buildStandalonePracticeHtml } from '../src/client/lib/offline-html';
import { getRoomStatus } from '../src/client/lib/api';
import { parseExcelRows } from '../src/client/lib/excel';
import { convertQuestionType } from '../src/client/views/DeckEditorView';
import { validateDisplayName } from '../src/shared/profanity';
import { parseChoiceAnswerKey, parseQuickPaste } from '../src/shared/quick-paste';
import { SAMPLE_DECKS } from '../src/shared/samples';
import {
  DEFAULT_ROOM_SETTINGS,
  type ABCDAnswer,
  type OrderAnswer,
  type QuizDeck,
  type QuizQuestion,
  type TextAnswer,
} from '../src/shared/types';
import {
  QuizRoomEngine,
  type RoomStorageAdapter,
  type StoredAnswer,
  type StoredPlayer,
  type StoredQuestionMedia,
  type StoredRoomMeta,
} from '../src/worker/room-engine';

class KickedAwareStore implements RoomStorageAdapter {
  meta: StoredRoomMeta | null = null;
  questions: QuizQuestion[] = [];
  media = new Map<number, StoredQuestionMedia>();
  players = new Map<string, StoredPlayer>();
  answers = new Map<string, StoredAnswer>();
  alarmAt: number | null = null;

  getMeta() { return this.meta ? structuredClone(this.meta) : null; }
  saveMeta(m: StoredRoomMeta) { this.meta = structuredClone(m); }
  setQuestions(qs: QuizQuestion[], media?: Map<number, StoredQuestionMedia>) {
    this.questions = structuredClone(qs);
    this.media.clear();
    if (media) for (const [k, v] of media) this.media.set(k, { mime: v.mime, bytes: new Uint8Array(v.bytes) });
  }
  getQuestion(i: number) { return this.questions[i] ? structuredClone(this.questions[i]!) : null; }
  hasQuestionMedia(i: number) { return this.media.has(i); }
  getQuestionMedia(i: number) { const m = this.media.get(i); return m ? { mime: m.mime, bytes: new Uint8Array(m.bytes) } : null; }
  getQuestionCount() { return this.questions.length; }
  getAllQuestionsMeta() { return this.questions.map((q, index) => ({ index, type: q.type, question: q.question })); }
  getPlayer(id: string) { const p = this.players.get(id); return p ? structuredClone(p) : null; }
  listActivePlayers() { return Array.from(this.players.values()).filter((p) => !p.kicked).map((p) => structuredClone(p)); }
  countActivePlayers() { return this.listActivePlayers().length; }
  upsertPlayer(p: StoredPlayer) { this.players.set(p.id, structuredClone(p)); }
  insertAnswerIfAbsent(a: StoredAnswer) {
    const k = `${a.playerId}:${a.questionIndex}`;
    if (this.answers.has(k)) return false;
    this.answers.set(k, structuredClone(a));
    return true;
  }
  countAnswersForQuestion(qi: number) {
    return Array.from(this.answers.values()).filter((a) => {
      const p = this.players.get(a.playerId);
      return a.questionIndex === qi && Boolean(p && !p.kicked);
    }).length;
  }
  getAnswersForQuestion(qi: number) {
    return Array.from(this.answers.values()).filter((a) => {
      const p = this.players.get(a.playerId);
      return a.questionIndex === qi && Boolean(p && !p.kicked);
    });
  }
  getPlayerAnswer(pid: string, qi: number) { return this.answers.get(`${pid}:${qi}`) ?? null; }
  getAllAnswers() { return Array.from(this.answers.values()); }
  runInTransaction<T>(fn: () => T): T { return fn(); }
  async wipeAll() { this.meta = null; this.questions = []; this.media.clear(); this.players.clear(); this.answers.clear(); this.alarmAt = null; }
  async scheduleAlarm(at: number) { this.alarmAt = at; }
}

describe('Wave 2 (P1) regressions', () => {
  it('#07 quick-paste: ignores trailing formula/comment in Đáp án, supports compact AC, splits 1./2., ignores trailing *', () => {
    expect([...parseChoiceAnswerKey('B (vì a = F/m)', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('A (2 điểm)', { maxLetter: 'D', allowDigits: true })]).toEqual(['A']);
    expect([...parseChoiceAnswerKey('B - F = ma', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('B - vì đúng', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('B – A là sai', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('B - A là sai', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('B - C là đáp án sai', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('B - AC', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('B - DC', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('B - F', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('A 2 điểm', { maxLetter: 'D', allowDigits: true })]).toEqual(['A']);
    expect([...parseChoiceAnswerKey('A - 2 điểm', { maxLetter: 'D', allowDigits: true })]).toEqual(['A']);
    expect([...parseChoiceAnswerKey('A - 2.0', { maxLetter: 'D', allowDigits: true })]).toEqual(['A']);
    expect([...parseChoiceAnswerKey('B + 1 điểm', { maxLetter: 'D', allowDigits: true })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('2.0', { maxLetter: 'D', allowDigits: true })]).toEqual([]);
    expect([...parseChoiceAnswerKey('B. Niutơn', { maxLetter: 'F' })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('AC', { maxLetter: 'F' })]).toEqual(['A', 'C']);
    expect([...parseChoiceAnswerKey('A, C', { maxLetter: 'F' })]).toEqual(['A', 'C']);
    expect([...parseChoiceAnswerKey('A-C', { maxLetter: 'F' })]).toEqual(['A', 'C']);
    expect([...parseChoiceAnswerKey('A & C', { maxLetter: 'F' })]).toEqual(['A', 'C']);
    expect([...parseChoiceAnswerKey('A và C', { maxLetter: 'F' })]).toEqual(['A', 'C']);
    expect([...parseChoiceAnswerKey('1, 3', { maxLetter: 'D', allowDigits: true })]).toEqual(['A', 'C']);
    expect([...parseChoiceAnswerKey('2 (chọn B)', { maxLetter: 'D', allowDigits: true })]).toEqual(['B']);
    expect([...parseChoiceAnswerKey('cafe', { maxLetter: 'F' })]).toEqual([]);
    expect([...parseChoiceAnswerKey('ba', { maxLetter: 'F' })]).toEqual([]);

    const text = `1. Định luật II Newton là:
A. F = m/a*
B. F = m.a
C. F = a/m
D. F = m + a
Đáp án: B (vì a = F/m)
2. Chọn các đại lượng vectơ:
A. Vận tốc
B. Quãng đường
C. Gia tốc
Đáp án: AC`;
    const res = parseQuickPaste(text);
    expect(res.errors).toHaveLength(0);
    expect(res.questions).toHaveLength(2);

    const q1 = res.questions[0]!;
    expect(q1.type).toBe('ABCD');
    expect((q1.answers as ABCDAnswer[]).map((a) => a.right)).toEqual([false, true, false, false]);
    expect((q1.answers as ABCDAnswer[])[0]!.answer).toBe('F = m/a*');

    const q2 = res.questions[1]!;
    expect(q2.type).toBe('CHECK');
    expect((q2.answers as ABCDAnswer[]).map((a) => a.right)).toEqual([true, false, true]);
  });

  it('#07 quick-paste: does not split numbered lines inside a stem or ORDER block', () => {
    const text = `1. Xét các phát biểu sau:
1. Vật chuyển động thẳng đều có $a = 0$.
2. Lực là nguyên nhân gây gia tốc.
A. Chỉ 1 đúng
B. Chỉ 2 đúng
*C. Cả 1 và 2 đúng

Câu 2: [Sắp xếp] Các bước:
1. Đặt vấn đề
2. Giả thuyết`;
    const res = parseQuickPaste(text);
    expect(res.errors).toHaveLength(0);
    expect(res.questions).toHaveLength(2);
    expect(res.questions[0]!.question).toContain('1. Vật chuyển động');
    expect(res.questions[1]!.type).toBe('ORDER');
    expect(res.questions[1]!.answers).toHaveLength(2);
  });

  it('#07 & #10 Excel: skips blank rows cleanly, ignores (2 điểm) in answer key, and writes white textColor', async () => {
    const buf = await writeXlsxFile([
      [
        { value: 'Dạng', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
        { value: 'Câu hỏi', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
        { value: 'Thời gian' },
        { value: 'A' },
        { value: 'B' },
        { value: 'C' },
        { value: 'D' },
        { value: 'Đáp án' },
        { value: 'Giải thích' },
      ],
      [
        { value: 'ABCD' },
        { value: 'Câu 1?' },
        { value: 20, type: Number },
        { value: 'Một' },
        { value: 'Hai' },
        { value: '' },
        { value: '' },
        { value: 'A (2 điểm)' },
        { value: '' },
      ],
      // Completely blank row between questions
      [{ value: null }, { value: null }, { value: null }, { value: null }, { value: null }, { value: null }, { value: null }, { value: null }, { value: null }],
      [
        { value: 'CHECK' },
        { value: 'Câu 2?' },
        { value: 25, type: Number },
        { value: 'Một' },
        { value: 'Hai' },
        { value: 'Ba' },
        { value: '' },
        { value: 'AC' },
        { value: '' },
      ],
    ]).toBuffer();

    // Verify #10: xl/styles.xml contains explicit FFFFFFFF font color and FF1E3A5F fill
    const entries = unzipSync(new Uint8Array(buf));
    const stylesXml = strFromU8(entries['xl/styles.xml']!);
    expect(stylesXml.toUpperCase()).toContain('FFFFFFFF');
    expect(stylesXml.toUpperCase()).toContain('FF1E3A5F');

    // Also verify excel.ts source uses textColor, never deprecated `color:`
    const excelSrc = (await import('../src/client/lib/excel.ts?raw')).default;
    expect(excelSrc).toContain("textColor: '#FFFFFF'");
    expect(excelSrc).not.toMatch(/\bcolor:\s*'#FFFFFF'/);

    // Verify #07 import using real read-excel-file/node on the generated .xlsx buffer
    const rows = await readXlsxFileNode(buf);
    const imported = parseExcelRows(rows);
    expect(imported.errors).toHaveLength(0);
    expect(imported.questions).toHaveLength(2);
    expect(imported.questions[0]!.type).toBe('ABCD');
    expect((imported.questions[0]!.answers as ABCDAnswer[]).map((a) => a.right)).toEqual([true, false]);
    expect(imported.questions[1]!.type).toBe('CHECK');
    expect((imported.questions[1]!.answers as ABCDAnswer[]).map((a) => a.right)).toEqual([true, false, true]);
  });

  it('#08 profanity: allows real Vietnamese names & VL/CL/DM labels while still blocking explicit profanity', () => {
    const allowed = [
      'Nguyễn Du',
      'Trần Anh Du',
      'Lê Minh Du',
      'Phạm Văn Dữ',
      '10A1 - VL',
      'Nhóm VL 10',
      '10 CL - Minh',
      'Cụt',
      'Nhóm DM',
      'Tổ 1 - Đủ',
      'Nguyễn Văn Dự',
      'Lê Hoàng Phúc',
      'Tổ 1 Lớp Lớn',
      'Bưởi Năm Roi',
      'Con đi học',
      'Con Đi',
    ];
    for (const name of allowed) {
      expect(validateDisplayName(name).ok, `Expected "${name}" allowed`).toBe(true);
    }

    const blocked = [
      'dm teacher',
      'dm thầy',
      'đm',
      'đụ',
      'lồn',
      'cặc',
      'buồi',
      'cứt',
      'đéo',
      'địt',
      'oc cho 123',
      'vcl qua',
      'dkm',
      'fuck you',
      'an cut',
      'con đĩ',
      'Con Đĩ',
    ];
    for (const bad of blocked) {
      expect(validateDisplayName(bad).ok, `Expected "${bad}" blocked`).toBe(false);
    }
  });

  it('#09 engine: excludes kicked player answers from counts/reveal and refuses pause on expired timer', async () => {
    const store = new KickedAwareStore();
    const engine = new QuizRoomEngine(store);
    const t0 = 1_700_000_000_000;
    const deck = structuredClone(SAMPLE_DECKS[0]!);
    await engine.initRoom({
      pin: '654321',
      title: deck.title,
      questions: deck.questions.slice(0, 1),
      settings: { ...DEFAULT_ROOM_SETTINGS, speedScoring: false },
      now: t0,
    });

    const p1 = await engine.joinPlayer({ name: 'HS 1', now: t0 + 10 });
    const p2 = await engine.joinPlayer({ name: 'HS 2', now: t0 + 20 });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    await engine.startOrNextQuestion(t0 + 100);
    await engine.submitAnswer({ playerId: p1.playerId, questionIndex: 0, submission: { type: 'ABCD', choice: 1 }, now: t0 + 500 });
    await engine.submitAnswer({ playerId: p2.playerId, questionIndex: 0, submission: { type: 'ABCD', choice: 0 }, now: t0 + 600 });

    // Kick p1 after answering
    expect(await engine.kickPlayer(p1.playerId, t0 + 700)).toBe(true);

    const hostSnap = engine.getHostSnapshot(new Set([p2.playerId]));
    expect(hostSnap?.players).toHaveLength(1);
    expect(hostSnap?.answeredCount).toBe(1);

    const bundle = engine.buildBroadcastBundle(new Set([p2.playerId]));
    expect(bundle?.hostSnapshot.answeredCount).toBe(1);

    // Attempt togglePause after timer expired (t0 + 100 + 20_000 = t0 + 20_100)
    expect(await engine.togglePause(t0 + 25_000)).toBe(false);
    // Late submission still rejected
    const late = await engine.submitAnswer({
      playerId: p2.playerId,
      questionIndex: 0,
      submission: { type: 'ABCD', choice: 1 },
      now: t0 + 25_100,
    });
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.code).toBe('time_up');

    // Reveal stats must reflect only active player p2 (1/1, 0 correct)
    await engine.revealAnswer(t0 + 26_000);
    const revSnap = engine.getHostSnapshot(new Set([p2.playerId]));
    expect(revSnap?.revealed?.stats.answeredCount).toBe(1);
    expect(revSnap?.revealed?.stats.totalPlayers).toBe(1);
    expect(revSnap?.revealed?.stats.correctCount).toBe(0);

    const exported = engine.buildExportPayload();
    expect(exported?.players).toHaveLength(1);
    expect(exported?.answers).toHaveLength(1);
  });

  it('#11 manifest includes 192x192 and 512x512 PNG icons', () => {
    const manifest = JSON.parse(manifestRaw) as { icons?: Array<{ src: string; sizes: string; type: string }> };
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }),
        expect.objectContaining({ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }),
      ]),
    );
  });

  it('#12 offline-html: renders MathML templates with zero innerHTML, blocks XSS inside math, enforces strict booleans & 44px buttons', () => {
    const deck: QuizDeck = {
      id: 'm1',
      title: 'Vật lí $v = \\dfrac{s}{t}$',
      description: 'Ôn tập',
      public: false,
      created_at: '2026-12-16T00:00:00Z',
      updated_at: '2026-12-16T00:00:00Z',
      questions: [
        {
          id: 'q1',
          type: 'ABCD',
          time: '20',
          question: 'Công thức vận tốc là gì? $v = \\dfrac{s}{t}$',
          answers: [
            { answer: '$v = s \\cdot t$', right: 'false' as unknown as boolean },
            { answer: '$v = \\dfrac{s}{t}$', right: true },
          ],
          explanation: 'Vì $v = \\dfrac{s}{t}$.',
        },
        {
          id: 'q2',
          type: 'ABCD',
          time: '20',
          question: 'Hostile math: $</template><script>alert(1)</script>$ and $<svg onload=alert(1)>$',
          answers: [
            { answer: 'A', right: true },
            { answer: 'B', right: false },
          ],
        },
        {
          id: 'q3',
          type: 'ORDER',
          time: '20',
          question: 'Biến chứa on trước dấu bằng: $\\text{one}=1$',
          answers: [
            { answer: '$x_1$', id: 0 },
            { answer: '$x_2$', id: 1 },
          ],
        },
      ],
    };

    const html = buildStandalonePracticeHtml(deck);
    expect(html).not.toContain('innerHTML');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<svg onload=alert(1)>');
    expect(html).toContain('<template id="tqs-m-0">');
    expect(html).toContain('<math');
    expect(html).toContain('mfrac');
    expect(html).toContain('.katex annotation{display:none}');
    expect(html).toContain('min-width:44px;min-height:44px');
    expect(html).toContain('shuffleNonIdentity');
    expect(html).toContain("e.key==='Enter'");
    expect(html).toContain("for:'ans-input'");
    expect(html).toContain('aria-pressed');
    expect(html).toContain('appendRich(box,a.rich,a.answer)');
    expect(html).toContain('one');
    // Strict boolean in embedded quiz JSON: "false" coerced to false, NOT true
    expect(html).not.toContain('"right":"false"');
    const jsonMatch = /<script id="quiz-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    expect(jsonMatch?.[1]).toBeTruthy();
    const parsed = JSON.parse(jsonMatch![1]!) as {
      questions: Array<{ questionRich?: unknown; answers: Array<{ right?: unknown }> }>;
    };
    expect(parsed.questions[0]!.answers[0]!.right).toBe(false);
    expect(parsed.questions[0]!.answers[1]!.right).toBe(true);
    // q3 (\text{one}=1) must render via MathML template rather than falling back to plain string
    expect(Array.isArray(parsed.questions[2]!.questionRich)).toBe(true);
  });

  it('#09 getRoomStatus treats captive-portal HTTP 200 HTML as networkError rather than closed room', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('<html><body>WiFi Login</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })) as typeof fetch;
    try {
      const res = await getRoomStatus('123456');
      expect(res.exists).toBe(false);
      expect(res.networkError).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('#13 convertQuestionType preserves options across ABCD, CHECK, VOTING, ORDER, TEXT', () => {
    const abcd: QuizQuestion = {
      id: 'q1',
      type: 'ABCD',
      time: '35',
      question: 'Gốc?',
      image: null,
      answers: [
        { answer: 'Đáp án A', right: false },
        { answer: 'Đáp án B', right: true },
        { answer: 'Đáp án C', right: false },
        { answer: 'Đáp án D', right: false },
      ],
    };
    const asCheck = convertQuestionType(abcd, 'CHECK');
    expect(asCheck.type).toBe('CHECK');
    expect(asCheck.time).toBe('35');
    expect((asCheck.answers as ABCDAnswer[]).map((a) => a.answer)).toEqual([
      'Đáp án A',
      'Đáp án B',
      'Đáp án C',
      'Đáp án D',
    ]);
    expect((asCheck.answers as ABCDAnswer[])[1]!.right).toBe(true);

    const asVoting = convertQuestionType(asCheck, 'VOTING');
    expect(asVoting.answers.map((a) => a.answer)).toEqual(['Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D']);

    // VOTING -> ABCD keeps texts without auto-assigning A as right
    const backToAbcd = convertQuestionType(asVoting, 'ABCD');
    expect((backToAbcd.answers as ABCDAnswer[]).every((a) => a.right === false)).toBe(true);

    const asOrder = convertQuestionType(abcd, 'ORDER');
    expect((asOrder.answers as OrderAnswer[]).map((a) => a.answer)).toEqual([
      'Đáp án A',
      'Đáp án B',
      'Đáp án C',
      'Đáp án D',
    ]);

    const asText = convertQuestionType(abcd, 'TEXT');
    expect((asText.answers as TextAnswer[]).map((a) => a.answer)).toEqual(['Đáp án B']);
  });
});
