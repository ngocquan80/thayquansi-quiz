// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import {
  LIMITS,
  type ABCDAnswer,
  type OrderAnswer,
  type QuizQuestion,
  type QuizQuestionType,
  type TextAnswer,
  type VotingAnswer,
} from './types';

export interface QuickPasteError {
  blockIndex: number;
  line: number;
  preview: string;
  message: string;
}

export interface QuickPasteResult {
  questions: QuizQuestion[];
  errors: QuickPasteError[];
}

const QUESTION_HEADER_RE = /^(?:(?:c[aâ]u|b[aà]i|question|q)\s*\d+\s*[:.)\-]|\d+\s*[.)])\s*(.*)$/i;
const OPTION_LINE_RE = /^(\*\s*)?(?:\(([A-Fa-f])\)|([A-Fa-f])\s*[.):])\s*(.+)$/;
const ANSWER_KEY_RE = /^(?:[đd][aá]p\s*[aá]n|da|answer|ans|key)\s*[:=\-]\s*(.+)$/i;
const TIME_LINE_RE = /^(?:th[ơờ]i\s*gian|time)\s*[:=\-]\s*(\d+)\s*s?$/i;
const EXPLAIN_LINE_RE = /^(?:gi[aả]i\s*th[ií]ch|l[ơờ]i\s*gi[aả]i|note)\s*[:=\-]\s*(.+)$/i;
const ORDER_ITEM_RE = /^(?:[-•+]|\d+\s*[.):])\s*(.+)$/;

const TYPE_TAG_MAP: Array<{ re: RegExp; type: QuizQuestionType }> = [
  { re: /\[(?:điền\s*ngắn|trả\s*lời\s*ngắn|text)\]/i, type: 'TEXT' },
  { re: /\[(?:bình\s*chọn|thăm\s*dò|voting|poll)\]/i, type: 'VOTING' },
  { re: /\[(?:sắp\s*xếp|thứ\s*tự|order)\]/i, type: 'ORDER' },
  { re: /\[(?:chọn\s*nhiều|nhiều\s*đáp\s*án|check)\]/i, type: 'CHECK' },
  { re: /\[(?:trắc\s*nghiệm|đúng\s*sai|abcd)\]/i, type: 'ABCD' },
];

function nextId(index: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `qp_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `qp_${Date.now().toString(36)}_${index}`;
}

function clampTime(sec: number): string {
  return String(Math.max(LIMITS.MIN_TIME_SEC, Math.min(LIMITS.MAX_TIME_SEC, Math.round(sec))));
}

/**
 * Parses leading choice-key tokens (e.g. "B", "AC", "A, C", "A-C", "A & C", "A và C")
 * while stopping at trailing comments, formulas, or parentheticals such as
 * "B (vì a = F/m)" or "A (2 điểm)".
 */
export function parseChoiceAnswerKey(
  raw: string,
  opts: { maxLetter: 'D' | 'F'; allowDigits?: boolean } = { maxLetter: 'F' },
): Set<string> {
  const out = new Set<string>();
  const text = raw.normalize('NFC').trim();
  if (!text) return out;

  const letterRe = opts.maxLetter === 'D' ? /^[A-D]$/i : /^[A-F]$/i;
  const isValidLetter = (ch: string) => letterRe.test(ch);
  const digitToLetter = (ch: string): string | null => {
    if (!opts.allowDigits) return null;
    if (ch === '1') return 'A';
    if (ch === '2') return 'B';
    if (ch === '3') return 'C';
    if (ch === '4') return 'D';
    return null;
  };
  const isWordChar = (ch: string | undefined) => Boolean(ch && /[\p{L}\p{N}]/u.test(ch));

  let pos = 0;
  const skipWs = () => {
    while (pos < text.length && /\s/.test(text[pos]!)) pos++;
  };

  const peekWordAt = (start: number): { word: string; end: number } => {
    let end = start;
    while (end < text.length && isWordChar(text[end])) end++;
    return { word: text.slice(start, end), end };
  };

  let keyKind: 'letter' | 'digit' | null = null;

  const readToken = (requireUppercaseCompact: boolean): boolean => {
    skipWs();
    if (pos >= text.length) return false;
    const { word, end } = peekWordAt(pos);
    if (!word) return false;
    // Reject variables that clearly start an equation like "a = F/m"
    const after = text.slice(end).trimStart();
    if (after.startsWith('=')) return false;

    const chars = [...word];
    if (keyKind !== 'digit' && chars.every((c) => isValidLetter(c))) {
      // Multi-letter compact runs (e.g. "AC", "ABD") must be uppercase with distinct letters
      // so ordinary lowercase words like "ba", "ca", "da", "cafe" are never misread as CHECK keys.
      if (chars.length > 1) {
        if (chars.length > 6) return false;
        if (requireUppercaseCompact && word !== word.toUpperCase()) return false;
        const uniq = new Set(chars.map((c) => c.toUpperCase()));
        if (uniq.size !== chars.length) return false;
      }
      keyKind = 'letter';
      for (const c of chars) out.add(c.toUpperCase());
      pos = end;
      return true;
    }

    if (
      keyKind !== 'letter' &&
      opts.allowDigits &&
      chars.length <= 4 &&
      chars.every((c) => digitToLetter(c) !== null)
    ) {
      // Reject decimal numbers such as "2.0"
      if (text[end] === '.' && /\d/.test(text[end + 1] ?? '')) return false;
      const uniq = new Set(chars);
      if (uniq.size !== chars.length) return false;
      keyKind = 'digit';
      for (const c of chars) {
        const mapped = digitToLetter(c);
        if (mapped) out.add(mapped);
      }
      pos = end;
      return true;
    }

    return false;
  };

  if (!readToken(true)) return out;

  while (pos < text.length) {
    const save = pos;
    skipWs();
    if (pos >= text.length) break;
    const hadSpace = pos > save;
    const ch = text[pos]!;

    // Stop immediately at explanation/punctuation boundaries (including both em-dash and en-dash)
    if (
      ch === '(' ||
      ch === '[' ||
      ch === ';' ||
      ch === ':' ||
      ch === '—' ||
      ch === '–' ||
      ch === '.' ||
      ch === ')'
    ) {
      break;
    }

    const rest = text.slice(pos);
    const conjMatch = /^(?:v[aà]|and)(?=\s|$)/i.exec(rest);
    if (conjMatch) {
      pos += conjMatch[0].length;
      if (readToken(true)) continue;
      pos = save;
      break;
    }

    // Spaced hyphen ("B - A là sai", "B - AC", "B - F") introduces an explanation; only tight "A-C" joins keys
    if (ch === '-') {
      if (hadSpace) break;
      pos++;
      if (pos < text.length && !/\s/.test(text[pos]!) && readToken(true)) continue;
      pos = save;
      break;
    }

    if (ch === ',' || ch === '+' || ch === '&' || ch === '/' || ch === '|') {
      pos++;
      if (readToken(true)) continue;
      pos = save;
      break;
    }

    // Space-separated subsequent key (e.g. "A C"): letters only, uppercase, never digits (avoids "A 2 điểm")
    if (hadSpace && keyKind === 'letter') {
      const { word } = peekWordAt(pos);
      if (
        word.length > 0 &&
        word === word.toUpperCase() &&
        [...word].every((c) => isValidLetter(c)) &&
        readToken(true)
      ) {
        continue;
      }
    }

    break;
  }

  return out;
}

/**
 * Parses Vietnamese quick-paste question text copied from Word, PDF, or AI chat.
 */
export function parseQuickPaste(
  rawText: string,
  defaultTimeSec: number = LIMITS.DEFAULT_TIME_SEC,
): QuickPasteResult {
  const normalized = rawText.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  interface RawBlock {
    startLine: number;
    lines: string[];
  }

  const blocks: RawBlock[] = [];
  let current: RawBlock | null = null;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = (lines[i] ?? '').trim();
    if (!trimmed) {
      if (current && current.lines.length > 0) {
        blocks.push(current);
        current = null;
      }
      continue;
    }

    // Start a new block on explicit "Câu N:" / "Bài N:", or on numbered "2. ..." once the
    // previous non-ORDER block already has options or an answer-key line (preserves numbered stems/lists).
    const isExplicitQuestionStart = /^(?:c[aâ]u|b[aà]i|question|q)\s*\d+\s*[:.)\-]/i.test(trimmed);
    const isNumberedQuestionStart = /^\d+\s*[.)]\s+/.test(trimmed);
    const prevBlockHasBody =
      current !== null &&
      current.lines.some((l) => OPTION_LINE_RE.test(l) || ANSWER_KEY_RE.test(l));
    const prevBlockIsOrder =
      current !== null &&
      /\[(?:sắp\s*xếp|thứ\s*tự|order)\]/i.test(current.lines[0] ?? '');
    if (
      current &&
      current.lines.length > 0 &&
      (isExplicitQuestionStart || (isNumberedQuestionStart && prevBlockHasBody && !prevBlockIsOrder))
    ) {
      blocks.push(current);
      current = null;
    }

    if (!current) {
      current = { startLine: i + 1, lines: [trimmed] };
    } else {
      current.lines.push(trimmed);
    }
  }
  if (current && current.lines.length > 0) {
    blocks.push(current);
  }

  const questions: QuizQuestion[] = [];
  const errors: QuickPasteError[] = [];

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx]!;
    let firstLine = block.lines[0] ?? '';
    const preview = firstLine.slice(0, 60);

    const headerMatch = QUESTION_HEADER_RE.exec(firstLine);
    if (headerMatch) {
      firstLine = (headerMatch[1] ?? '').trim();
    }

    let forcedType: QuizQuestionType | null = null;
    let timeSec = defaultTimeSec;

    // Extract inline tags like [30s] and [Bình chọn]
    const inlineTime = /\[(\d+)\s*s\]/i.exec(firstLine);
    if (inlineTime?.[1]) {
      timeSec = Number(inlineTime[1]);
      firstLine = firstLine.replace(inlineTime[0], '').trim();
    }
    for (const tag of TYPE_TAG_MAP) {
      if (tag.re.test(firstLine)) {
        forcedType = tag.type;
        firstLine = firstLine.replace(tag.re, '').trim();
        break;
      }
    }

    const stemLines: string[] = firstLine ? [firstLine] : [];
    const options: Array<{ letter: string; text: string; starred: boolean }> = [];
    const orderLines: string[] = [];
    let answerKeyText: string | null = null;
    let explanation: string | undefined;

    for (let lIdx = 1; lIdx < block.lines.length; lIdx++) {
      const line = block.lines[lIdx]!;
      const timeMatch = TIME_LINE_RE.exec(line);
      if (timeMatch?.[1]) {
        timeSec = Number(timeMatch[1]);
        continue;
      }
      const explainMatch = EXPLAIN_LINE_RE.exec(line);
      if (explainMatch?.[1]) {
        explanation = explainMatch[1].trim().slice(0, LIMITS.MAX_EXPLANATION_LENGTH);
        continue;
      }
      const keyMatch = ANSWER_KEY_RE.exec(line);
      if (keyMatch?.[1]) {
        answerKeyText = keyMatch[1].trim();
        continue;
      }

      if (forcedType === 'ORDER') {
        const ordMatch = ORDER_ITEM_RE.exec(line);
        if (ordMatch?.[1]) {
          orderLines.push(ordMatch[1].trim());
          continue;
        }
        const optFallback = OPTION_LINE_RE.exec(line);
        if (optFallback?.[4]) {
          orderLines.push(optFallback[4].trim());
          continue;
        }
      }

      const optMatch = OPTION_LINE_RE.exec(line);
      if (optMatch) {
        const starPrefix = Boolean(optMatch[1]);
        const letter = (optMatch[2] ?? optMatch[3] ?? '').toUpperCase();
        let text = (optMatch[4] ?? '').trim();
        let inlineMark = false;
        // Only recognize explicit trailing [x] or (đúng); leave trailing '*' alone so footnotes stay intact
        if (/\s*(?:\[x\]|\(đúng\))$/i.test(text)) {
          inlineMark = true;
          text = text.replace(/\s*(?:\[x\]|\(đúng\))$/i, '').trim();
        }
        options.push({ letter, text, starred: starPrefix || inlineMark });
        continue;
      }

      // If no options have started yet, treat as continuation of question stem
      if (options.length === 0 && orderLines.length === 0) {
        stemLines.push(line);
      } else if (options.length > 0) {
        // Multi-line option continuation
        const last = options[options.length - 1]!;
        last.text = `${last.text} ${line}`.trim();
      }
    }

    const stem = stemLines.join('\n').trim().slice(0, LIMITS.MAX_QUESTION_TEXT_LENGTH);
    if (!stem) {
      errors.push({
        blockIndex: bIdx + 1,
        line: block.startLine,
        preview,
        message: 'Thiếu nội dung câu hỏi.',
      });
      continue;
    }

    // ORDER
    if (forcedType === 'ORDER') {
      const items = orderLines
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((s) => s.length > 0)
        .map((s, idx): OrderAnswer => ({
          answer: s.slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
          id: idx,
        }));
      if (items.length < 2) {
        errors.push({
          blockIndex: bIdx + 1,
          line: block.startLine,
          preview,
          message: 'Câu [Sắp xếp] cần ít nhất 2 mục (gạch đầu dòng "- ..." theo đúng thứ tự).',
        });
        continue;
      }
      questions.push({
        id: nextId(bIdx),
        question: stem,
        time: clampTime(timeSec),
        type: 'ORDER',
        answers: items,
        image: null,
        ...(explanation ? { explanation } : {}),
      });
      continue;
    }

    // TEXT (explicit tag, OR no options provided + "Đáp án: ..." present)
    if (forcedType === 'TEXT' || (options.length === 0 && answerKeyText)) {
      if (!answerKeyText) {
        errors.push({
          blockIndex: bIdx + 1,
          line: block.startLine,
          preview,
          message: 'Câu [Điền ngắn] cần dòng "Đáp án: ..." (nhiều đáp án ngăn bởi dấu |).',
        });
        continue;
      }
      const accepted: TextAnswer[] = answerKeyText
        .split('|')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .slice(0, 12)
        .map((answer) => ({
          answer: answer.slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
          case_sensitive: false,
        }));
      if (accepted.length === 0) {
        errors.push({
          blockIndex: bIdx + 1,
          line: block.startLine,
          preview,
          message: 'Dòng "Đáp án:" đang bị trống.',
        });
        continue;
      }
      questions.push({
        id: nextId(bIdx),
        question: stem,
        time: clampTime(timeSec),
        type: 'TEXT',
        answers: accepted,
        image: null,
        ...(explanation ? { explanation } : {}),
      });
      continue;
    }

    // VOTING
    if (forcedType === 'VOTING') {
      if (options.length < 2) {
        errors.push({
          blockIndex: bIdx + 1,
          line: block.startLine,
          preview,
          message: 'Câu [Bình chọn] cần ít nhất 2 phương án A., B. ...',
        });
        continue;
      }
      const votingAnswers: VotingAnswer[] = options
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .map((o) => ({ answer: o.text.slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH) }));
      questions.push({
        id: nextId(bIdx),
        question: stem,
        time: clampTime(timeSec),
        type: 'VOTING',
        answers: votingAnswers,
        image: null,
        ...(explanation ? { explanation } : {}),
      });
      continue;
    }

    // ABCD / CHECK
    if (options.length < 2) {
      errors.push({
        blockIndex: bIdx + 1,
        line: block.startLine,
        preview,
        message: 'Cần ít nhất 2 đáp án dạng A. ... B. ... (hoặc thêm dòng "Đáp án: ..." cho câu trả lời ngắn).',
      });
      continue;
    }

    const keyLetters = answerKeyText
      ? parseChoiceAnswerKey(answerKeyText, { maxLetter: 'F' })
      : new Set<string>();

    const abcdAnswers: ABCDAnswer[] = options.slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION).map((o) => ({
      answer: o.text.slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
      right: o.starred || keyLetters.has(o.letter),
    }));

    const rightCount = abcdAnswers.filter((a) => a.right).length;
    if (rightCount === 0) {
      errors.push({
        blockIndex: bIdx + 1,
        line: block.startLine,
        preview,
        message: 'Chưa đánh dấu đáp án đúng (thêm dấu * trước đáp án đúng, ví dụ *B. ..., hoặc thêm dòng "Đáp án: B").',
      });
      continue;
    }

    const resolvedType: QuizQuestionType =
      forcedType === 'CHECK' || rightCount > 1 ? 'CHECK' : 'ABCD';

    questions.push({
      id: nextId(bIdx),
      question: stem,
      time: clampTime(timeSec),
      type: resolvedType,
      answers: abcdAnswers,
      image: null,
      ...(explanation ? { explanation } : {}),
    });
  }

  return { questions, errors };
}

export const QUICK_PASTE_PLACEHOLDER = `Câu 1: Đơn vị đo lực trong hệ SI là gì?
A. Kilôgam (kg)
*B. Niutơn (N)
C. Mét trên giây (m/s)
D. Jun (J)
Giải thích: Trong hệ SI, lực được đo bằng niutơn (kí hiệu N).

Câu 2: [Chọn nhiều] [30s] Những đại lượng nào sau đây là đại lượng vectơ?
*A. Vận tốc
B. Quãng đường
*C. Gia tốc
D. Thời gian

Câu 3: Gia tốc rơi tự do chuẩn thường lấy bằng bao nhiêu m/s²?
Đáp án: 9,8 | 9.8 | 9,81 | 9.81

Câu 4: [Sắp xếp] Sắp xếp các bước phương pháp thực nghiệm Vật lí:
- Xác định vấn đề cần nghiên cứu
- Đưa ra giả thuyết
- Thiết kế và tiến hành thí nghiệm
- Rút ra kết luận

Câu 5: [Bình chọn] Em thấy phần bài học hôm nay thế nào?
A. Rất dễ hiểu
B. Hiểu cơ bản
C. Cần thêm ví dụ minh họa`;
