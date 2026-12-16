// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import {
  LIMITS,
  type ABCDAnswer,
  type AnswerSubmission,
  type OrderAnswer,
  type QuizQuestion,
  type RoomExportPayload,
  type RoomSettings,
  type TextAnswer,
  type VotingAnswer,
} from './types';

export const BASE_QUESTION_POINTS = 1000;

/**
 * Strictly validates and strips untrusted WebSocket answer payloads against the active question.
 * Returns null if shape, type, bounds, or element types are invalid.
 */
export function sanitizeAnswerSubmission(
  raw: unknown,
  question: QuizQuestion,
): AnswerSubmission | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== question.type) return null;

  if (question.type === 'ABCD' || question.type === 'VOTING') {
    const choice = obj.choice;
    if (
      typeof choice !== 'number' ||
      !Number.isInteger(choice) ||
      choice < 0 ||
      choice >= question.answers.length
    ) {
      return null;
    }
    return question.type === 'ABCD'
      ? { type: 'ABCD', choice }
      : { type: 'VOTING', choice };
  }

  if (question.type === 'CHECK') {
    if (!Array.isArray(obj.choices) || obj.choices.length > question.answers.length * 2) {
      return null;
    }
    const cleanSet = new Set<number>();
    for (const c of obj.choices) {
      if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c >= question.answers.length) {
        return null;
      }
      cleanSet.add(c);
    }
    return { type: 'CHECK', choices: Array.from(cleanSet).sort((a, b) => a - b) };
  }

  if (question.type === 'TEXT') {
    if (typeof obj.text !== 'string') return null;
    return {
      type: 'TEXT',
      text: obj.text.trim().slice(0, LIMITS.MAX_TEXT_SUBMISSION_LENGTH),
    };
  }

  // ORDER
  if (!Array.isArray(obj.tokens) || obj.tokens.length !== question.answers.length) {
    return null;
  }
  const tokens: string[] = [];
  for (const t of obj.tokens) {
    if (typeof t !== 'string' || t.length === 0 || t.length > 32) return null;
    tokens.push(t);
  }
  return { type: 'ORDER', tokens };
}

export function normalizeTextAnswer(raw: string, caseSensitive: boolean): string {
  const cleaned = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  return caseSensitive ? cleaned : cleaned.toLocaleLowerCase('vi-VN');
}

export function computeSpeedPoints(
  basePoints: number,
  elapsedMs: number,
  timeLimitSec: number,
  speedScoring: boolean,
  multiplier = 1,
): number {
  const safeMult = multiplier > 0 && multiplier <= 3 ? multiplier : 1;
  if (!speedScoring) {
    return Math.round(basePoints * safeMult);
  }
  const limitMs = Math.max(1000, timeLimitSec * 1000);
  const clamped = Math.max(0, Math.min(limitMs, elapsedMs));
  // Range: 500..1000 points for full correctness, encouraging accuracy first + speed bonus
  const ratio = 1 - clamped / limitMs;
  const speedFactor = 0.5 + 0.5 * ratio;
  return Math.round(basePoints * speedFactor * safeMult);
}

export interface GradeResult {
  isCorrect: boolean | null; // null for VOTING
  points: number;
  answerDisplay: string;
}

export function gradeAnswer(
  question: QuizQuestion,
  submission: AnswerSubmission,
  elapsedMs: number,
  settings: RoomSettings,
  orderTokenToOriginalIndex?: Map<string, number>,
): GradeResult {
  const timeLimitSec = Math.max(5, Number(question.time) || 20);
  const mult = question.score_multiplier ?? 1;

  if (question.type === 'VOTING') {
    const opts = question.answers as VotingAnswer[];
    if (
      submission.type !== 'VOTING' ||
      typeof submission.choice !== 'number' ||
      !Number.isInteger(submission.choice) ||
      submission.choice < 0 ||
      submission.choice >= opts.length
    ) {
      return { isCorrect: null, points: 0, answerDisplay: '(Không hợp lệ)' };
    }
    return {
      isCorrect: null,
      points: 0,
      answerDisplay: `${String.fromCharCode(65 + submission.choice)}. ${opts[submission.choice]!.answer}`,
    };
  }

  if (question.type === 'ABCD') {
    const opts = question.answers as ABCDAnswer[];
    if (
      submission.type !== 'ABCD' ||
      typeof submission.choice !== 'number' ||
      !Number.isInteger(submission.choice) ||
      submission.choice < 0 ||
      submission.choice >= opts.length
    ) {
      return { isCorrect: false, points: 0, answerDisplay: '(Không hợp lệ)' };
    }
    const chosen = opts[submission.choice]!;
    const isCorrect = chosen.right === true;
    const points = isCorrect
      ? computeSpeedPoints(BASE_QUESTION_POINTS, elapsedMs, timeLimitSec, settings.speedScoring, mult)
      : 0;
    return {
      isCorrect,
      points,
      answerDisplay: `${String.fromCharCode(65 + submission.choice)}. ${chosen.answer}`,
    };
  }

  if (question.type === 'CHECK') {
    const opts = question.answers as ABCDAnswer[];
    if (submission.type !== 'CHECK' || !Array.isArray(submission.choices)) {
      return { isCorrect: false, points: 0, answerDisplay: '(Không hợp lệ)' };
    }
    const uniqueChoices = Array.from(
      new Set(submission.choices.filter((c) => Number.isInteger(c) && c >= 0 && c < opts.length)),
    ).sort((a, b) => a - b);

    const correctSet = new Set<number>();
    opts.forEach((o, i) => {
      if (o.right === true) correctSet.add(i);
    });

    const display =
      uniqueChoices.length > 0
        ? uniqueChoices.map((i) => String.fromCharCode(65 + i)).join(', ')
        : '(Chưa chọn)';

    let hits = 0;
    let wrongs = 0;
    for (const c of uniqueChoices) {
      if (correctSet.has(c)) hits++;
      else wrongs++;
    }

    const exactMatch = hits === correctSet.size && wrongs === 0 && correctSet.size > 0;
    if (exactMatch) {
      return {
        isCorrect: true,
        points: computeSpeedPoints(BASE_QUESTION_POINTS, elapsedMs, timeLimitSec, settings.speedScoring, mult),
        answerDisplay: display,
      };
    }

    if (settings.partialCheckScoring && correctSet.size > 0) {
      const fraction = Math.max(0, (hits - wrongs) / correctSet.size);
      const pts =
        fraction > 0
          ? Math.round(
              computeSpeedPoints(BASE_QUESTION_POINTS, elapsedMs, timeLimitSec, settings.speedScoring, mult) *
                fraction,
            )
          : 0;
      return { isCorrect: false, points: pts, answerDisplay: display };
    }

    return { isCorrect: false, points: 0, answerDisplay: display };
  }

  if (question.type === 'TEXT') {
    const accepted = question.answers as TextAnswer[];
    if (submission.type !== 'TEXT' || typeof submission.text !== 'string') {
      return { isCorrect: false, points: 0, answerDisplay: '' };
    }
    const raw = submission.text.trim().slice(0, 160);
    const matched = accepted.some(
      (a) =>
        normalizeTextAnswer(raw, a.case_sensitive === true) ===
        normalizeTextAnswer(a.answer, a.case_sensitive === true),
    );
    return {
      isCorrect: matched,
      points: matched
        ? computeSpeedPoints(BASE_QUESTION_POINTS, elapsedMs, timeLimitSec, settings.speedScoring, mult)
        : 0,
      answerDisplay: raw || '(Bỏ trống)',
    };
  }

  // ORDER
  const items = question.answers as OrderAnswer[];
  if (submission.type !== 'ORDER' || !Array.isArray(submission.tokens) || submission.tokens.length !== items.length) {
    return { isCorrect: false, points: 0, answerDisplay: '(Không hợp lệ)' };
  }
  const indices: number[] = [];
  const seen = new Set<number>();
  for (const tok of submission.tokens) {
    const idx = orderTokenToOriginalIndex ? orderTokenToOriginalIndex.get(tok) : Number(tok);
    if (idx === undefined || !Number.isInteger(idx) || idx < 0 || idx >= items.length || seen.has(idx)) {
      return { isCorrect: false, points: 0, answerDisplay: '(Không hợp lệ)' };
    }
    seen.add(idx);
    indices.push(idx);
  }
  const exactOrder = indices.every((origIdx, pos) => origIdx === pos);
  const display = indices.map((origIdx) => `${origIdx + 1}`).join(' → ');
  return {
    isCorrect: exactOrder,
    points: exactOrder
      ? computeSpeedPoints(BASE_QUESTION_POINTS, elapsedMs, timeLimitSec, settings.speedScoring, mult)
      : 0,
    answerDisplay: display,
  };
}

/**
 * Neutralizes CSV / Excel formula injection (OWASP CSV Injection defense).
 */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r\n|\r|\n/g, ' ');
  const trimmedStart = str.replace(/^[ \t\u00A0]+/, '');
  if (/^[=+\-@\t\r]/.test(str) || /^[=+\-@]/.test(trimmedStart)) {
    return `'${str}`;
  }
  return str;
}

function escapeCsvField(value: unknown): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Generates UTF-8 with BOM CSV string so Excel on Windows renders Vietnamese properly.
 */
export function buildCsvReport(payload: RoomExportPayload): string {
  const headers = [
    'Hạng',
    'Tên hiển thị',
    'Tổng điểm',
    'Số câu đúng',
    ...payload.questions.map((q) => `Câu ${q.index + 1}`),
  ];

  const sortedPlayers = [...payload.players].sort((a, b) => b.score - a.score || b.correctCount - a.correctCount);
  const answerLookup = new Map<string, string>();
  for (const ans of payload.answers) {
    const tag = ans.isCorrect === null ? '' : ans.isCorrect ? ' [Đúng]' : ' [Sai]';
    answerLookup.set(`${ans.playerId}:${ans.questionIndex}`, `${ans.answerDisplay}${tag} (${ans.points}đ)`);
  }

  const lines: string[] = [headers.map(escapeCsvField).join(',')];
  sortedPlayers.forEach((p, idx) => {
    const row = [
      idx + 1,
      p.name,
      p.score,
      p.correctCount,
      ...payload.questions.map((q) => answerLookup.get(`${p.id}:${q.index}`) ?? '—'),
    ];
    lines.push(row.map(escapeCsvField).join(','));
  });

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
