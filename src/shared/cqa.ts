// SPDX-FileCopyrightText: 2023 Marlon W (Mawoka)
// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
//
// Binary .cqa (ClassQuizArchive) codec matching mawoka-myblock/ClassQuiz
// classquiz/routers/eximport.py & classquiz/routers/cqa-file-format.md
// pinned at commit bcaac450f505aa8a6dbdc06b9e28512c2de7f5aa.

import { Gunzip, gzipSync } from 'fflate';
import {
  LIMITS,
  SUPPORTED_QUESTION_TYPES,
  type ABCDAnswer,
  type OrderAnswer,
  type QuizDeck,
  type QuizQuestion,
  type QuizQuestionType,
  type TextAnswer,
  type VotingAnswer,
} from './types';

export const QUIZ_DELIMITER = new Uint8Array([0xc7, 0xc7, 0xc7, 0x00]);
export const IMAGE_DELIMITER = new Uint8Array([0xc6, 0xc6, 0xc6, 0x00]);
export const IMAGE_INDEX_DELIMITER = new Uint8Array([0xc5, 0xc5, 0x00]);

export type SafeImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export function detectSafeImageMime(bytes: Uint8Array): SafeImageMime | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a or GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // Explicitly rejects SVG, HTML, scripts, PDF, etc.
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function parseDataImageUrl(dataUrl: string): { mime: SafeImageMime; bytes: Uint8Array } | null {
  const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const declared = match[1] as SafeImageMime;
  const b64 = match[2];
  if (!b64) return null;
  try {
    const bytes = base64ToBytes(b64);
    const detected = detectSafeImageMime(bytes);
    if (!detected || detected !== declared) return null;
    return { mime: detected, bytes };
  } catch {
    return null;
  }
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
  const limit = haystack.length - needle.length;
  if (needle.length === 0 || limit < start) return -1;
  const first = needle[0];
  for (let i = start; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    let matched = true;
    for (let j = 1; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Streaming gzip decompression with strict output byte ceiling (gzip-bomb defense).
 */
export function gunzipWithLimit(compressed: Uint8Array, maxBytes: number): Uint8Array {
  if (compressed.length < 2 || compressed[0] !== 0x1f || compressed[1] !== 0x8b) {
    throw new Error('Tệp không đúng định dạng nén gzip của .cqa.');
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let exceeded = false;
  let finished = false;
  let streamError: Error | null = null;

  const gunzip = new Gunzip((chunk, final) => {
    if (exceeded) return;
    total += chunk.length;
    if (total > maxBytes) {
      exceeded = true;
      return;
    }
    chunks.push(chunk.slice());
    if (final) finished = true;
  });

  // Push in 16 KiB slices so fflate triggers callbacks incrementally and stops early on bombs.
  const sliceSize = 16 * 1024;
  try {
    for (let i = 0; i < compressed.length; i += sliceSize) {
      const end = Math.min(i + sliceSize, compressed.length);
      gunzip.push(compressed.subarray(i, end), end === compressed.length);
      if (exceeded) {
        throw new Error(`Dữ liệu đề sau giải nén vượt quá giới hạn ${(maxBytes / (1024 * 1024)).toFixed(0)} MiB.`);
      }
    }
  } catch (err) {
    streamError = err instanceof Error ? err : new Error('Không thể giải nén tệp .cqa.');
  }

  if (exceeded) {
    throw new Error(`Dữ liệu đề sau giải nén vượt quá giới hạn ${(maxBytes / (1024 * 1024)).toFixed(0)} MiB.`);
  }
  if (streamError) throw streamError;
  if (!finished) {
    throw new Error('Tệp .cqa bị cắt cụt hoặc hỏng dữ liệu nén.');
  }
  return concatBytes(chunks);
}

function makeId(prefix: string, idx: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${idx}`;
}

function sanitizeColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : undefined;
}

function clampTimeSec(value: unknown): string {
  const num = Number(typeof value === 'string' ? value.trim() : value);
  if (!Number.isFinite(num)) return String(LIMITS.DEFAULT_TIME_SEC);
  return String(Math.max(LIMITS.MIN_TIME_SEC, Math.min(LIMITS.MAX_TIME_SEC, Math.round(num))));
}

export interface DecodeCqaResult {
  deck: QuizDeck;
  warnings: string[];
  skippedTypes: string[];
}

export function decodeCqa(data: Uint8Array): DecodeCqaResult {
  const splitIdx = indexOfBytes(data, QUIZ_DELIMITER);
  if (splitIdx === -1) {
    throw new Error('Tệp không phải định dạng .cqa của ClassQuiz (thiếu dấu ngăn cách).');
  }

  const compressedQuiz = data.subarray(0, splitIdx);
  const imagesSection = data.subarray(splitIdx + QUIZ_DELIMITER.length);

  const jsonBytes = gunzipWithLimit(compressedQuiz, LIMITS.MAX_UNPACKED_QUIZ_BYTES);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(jsonBytes));
  } catch {
    throw new Error('Nội dung JSON bên trong tệp .cqa không hợp lệ.');
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Cấu trúc gốc của tệp .cqa không hợp lệ.');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.questions)) {
    throw new Error('Tệp .cqa không có danh sách câu hỏi.');
  }
  if (obj.questions.length > LIMITS.MAX_IMPORT_QUESTIONS) {
    throw new Error(`Tệp .cqa chứa quá ${LIMITS.MAX_IMPORT_QUESTIONS} câu hỏi.`);
  }

  const warnings: string[] = [];
  const skippedTypesSet = new Set<string>();

  // Parse image blocks safely
  const imageMap = new Map<string, string>();
  let cursor = 0;
  while (cursor < imagesSection.length) {
    const startBlock = indexOfBytes(imagesSection, IMAGE_DELIMITER, cursor);
    if (startBlock === -1) break;
    const contentStart = startBlock + IMAGE_DELIMITER.length;
    const nextBlock = indexOfBytes(imagesSection, IMAGE_DELIMITER, contentStart);
    const block =
      nextBlock === -1
        ? imagesSection.subarray(contentStart)
        : imagesSection.subarray(contentStart, nextBlock);
    cursor = nextBlock === -1 ? imagesSection.length : nextBlock;

    const idxSep = indexOfBytes(block, IMAGE_INDEX_DELIMITER);
    if (idxSep === -1) continue;
    const keyText = new TextDecoder('utf-8').decode(block.subarray(0, idxSep)).trim();
    if (!/^-?\d+$/.test(keyText)) continue;
    const imgBytes = block.subarray(idxSep + IMAGE_INDEX_DELIMITER.length);
    if (imgBytes.length === 0) continue;
    if (imgBytes.length > LIMITS.MAX_IMPORT_IMAGE_BYTES) {
      warnings.push(`Ảnh tại vị trí ${keyText} vượt quá 10 MiB và đã được bỏ qua.`);
      continue;
    }
    const mime = detectSafeImageMime(imgBytes);
    if (!mime) {
      warnings.push(`Ảnh tại vị trí ${keyText} không phải JPEG/PNG/WebP/GIF hợp lệ (đã chặn vì an toàn, gồm cả SVG).`);
      continue;
    }
    imageMap.set(keyText, `data:${mime};base64,${bytesToBase64(imgBytes)}`);
  }

  const questions: QuizQuestion[] = [];
  for (let i = 0; i < obj.questions.length; i++) {
    const item = obj.questions[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      warnings.push(`Câu thứ ${i + 1} không hợp lệ, đã bỏ qua.`);
      continue;
    }
    const q = item as Record<string, unknown>;
    const rawType = typeof q.type === 'string' && q.type.trim() ? q.type.trim().toUpperCase() : 'ABCD';
    if (!SUPPORTED_QUESTION_TYPES.includes(rawType as QuizQuestionType)) {
      skippedTypesSet.add(rawType);
      warnings.push(`Câu thứ ${i + 1} dùng dạng "${rawType}" chưa bật ở bản đầu — đã bỏ qua an toàn.`);
      continue;
    }
    const qType = rawType as QuizQuestionType;
    const questionText = typeof q.question === 'string' ? q.question.trim().slice(0, LIMITS.MAX_QUESTION_TEXT_LENGTH) : '';
    if (!questionText) {
      warnings.push(`Câu thứ ${i + 1} bị trống nội dung câu hỏi, đã bỏ qua.`);
      continue;
    }

    const rawAnswers = q.answers;
    if (!Array.isArray(rawAnswers)) {
      warnings.push(`Câu thứ ${i + 1} thiếu danh sách đáp án, đã bỏ qua.`);
      continue;
    }

    let answers: QuizQuestion['answers'];
    if (qType === 'ABCD' || qType === 'CHECK') {
      let hadInvalidRightType = false;
      const parsed: ABCDAnswer[] = [];
      for (const rawAns of rawAnswers.slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)) {
        if (!rawAns || typeof rawAns !== 'object' || Array.isArray(rawAns)) continue;
        const a = rawAns as Record<string, unknown>;
        const answerText = String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH);
        if (!answerText) continue;
        if (a.right !== undefined && typeof a.right !== 'boolean') {
          hadInvalidRightType = true;
        }
        const safeColor = sanitizeColor(a.color);
        parsed.push({
          answer: answerText,
          right: a.right === true,
          ...(safeColor ? { color: safeColor } : {}),
        });
      }
      if (parsed.length < 2) {
        warnings.push(`Câu thứ ${i + 1} cần ít nhất 2 lựa chọn, đã bỏ qua.`);
        continue;
      }
      if (hadInvalidRightType) {
        warnings.push(
          `Câu thứ ${i + 1}: có giá trị "right" không phải kiểu true/false — đã đặt về sai để thầy/cô kiểm tra lại.`,
        );
      }
      const rightCount = parsed.filter((a) => a.right).length;
      if (rightCount === 0) {
        warnings.push(
          `Câu thứ ${i + 1}: chưa đánh dấu đáp án đúng — vui lòng chọn lại trong Trình soạn trước khi mở phòng Live.`,
        );
      } else if (qType === 'ABCD' && rightCount > 1) {
        warnings.push(
          `Câu thứ ${i + 1} (ABCD): đang có ${rightCount} đáp án đúng — vui lòng chỉ giữ 1 đáp án đúng hoặc đổi sang dạng CHECK.`,
        );
      }
      answers = parsed;
    } else if (qType === 'TEXT') {
      let hadInvalidCaseType = false;
      const parsed: TextAnswer[] = [];
      for (const rawAns of rawAnswers.slice(0, 12)) {
        if (!rawAns || typeof rawAns !== 'object' || Array.isArray(rawAns)) continue;
        const a = rawAns as Record<string, unknown>;
        const answerText = String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH);
        if (!answerText) continue;
        if (a.case_sensitive !== undefined && typeof a.case_sensitive !== 'boolean') {
          hadInvalidCaseType = true;
        }
        parsed.push({
          answer: answerText,
          case_sensitive: a.case_sensitive === true,
        });
      }
      if (parsed.length < 1) {
        warnings.push(`Câu trả lời ngắn thứ ${i + 1} thiếu đáp án đúng, đã bỏ qua.`);
        continue;
      }
      if (hadInvalidCaseType) {
        warnings.push(`Câu trả lời ngắn thứ ${i + 1}: trường phân biệt HOA/thường không hợp lệ, đã đặt về không phân biệt.`);
      }
      answers = parsed;
    } else if (qType === 'VOTING') {
      const parsed: VotingAnswer[] = rawAnswers
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a) => ({
          answer: String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
          ...(sanitizeColor(a.color) ? { color: sanitizeColor(a.color) } : {}),
        }))
        .filter((a) => a.answer.length > 0);
      if (parsed.length < 2) {
        warnings.push(`Câu bình chọn thứ ${i + 1} cần ít nhất 2 phương án, đã bỏ qua.`);
        continue;
      }
      answers = parsed;
    } else {
      // ORDER
      const parsed: OrderAnswer[] = rawAnswers
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a, idx) => ({
          answer: String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
          ...(sanitizeColor(a.color) ? { color: sanitizeColor(a.color) } : {}),
          id: typeof a.id === 'number' ? a.id : idx,
        }))
        .filter((a) => a.answer.length > 0);
      if (parsed.length < 2) {
        warnings.push(`Câu sắp xếp thứ ${i + 1} cần ít nhất 2 mục, đã bỏ qua.`);
        continue;
      }
      answers = parsed;
    }

    let imgDataUrl: string | null = null;
    if (q.image !== null && q.image !== undefined && q.image !== '') {
      const key = String(q.image).trim();
      if (imageMap.has(key)) {
        imgDataUrl = imageMap.get(key) ?? null;
      } else if (imageMap.has(String(i))) {
        imgDataUrl = imageMap.get(String(i)) ?? null;
      }
    }

    const explanation =
      typeof q.explanation === 'string' && q.explanation.trim()
        ? q.explanation.trim().slice(0, LIMITS.MAX_EXPLANATION_LENGTH)
        : undefined;

    questions.push({
      id: makeId('q', i),
      question: questionText,
      time: clampTimeSec(q.time),
      type: qType,
      answers,
      image: imgDataUrl,
      ...(explanation ? { explanation } : {}),
      hide_results: q.hide_results === true,
      score_multiplier:
        typeof q.score_multiplier === 'number' && q.score_multiplier > 0 && q.score_multiplier <= 3
          ? q.score_multiplier
          : 1,
    });
  }

  const now = new Date().toISOString();
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim().slice(0, LIMITS.MAX_TITLE_LENGTH)
      : 'Bộ đề nhập từ ClassQuiz';
  const description =
    typeof obj.description === 'string' ? obj.description.trim().slice(0, LIMITS.MAX_DESC_LENGTH) : '';

  const coverImage =
    obj.cover_image !== null && obj.cover_image !== undefined && imageMap.has(String(obj.cover_image))
      ? (imageMap.get(String(obj.cover_image)) ?? null)
      : (imageMap.get('-1') ?? null);

  return {
    deck: {
      id: makeId('deck', 0),
      title,
      description,
      public: false,
      questions,
      cover_image: coverImage,
      created_at: typeof obj.created_at === 'string' ? obj.created_at : now,
      updated_at: typeof obj.updated_at === 'string' ? obj.updated_at : now,
      ...(sanitizeColor(obj.background_color) ? { background_color: sanitizeColor(obj.background_color) } : {}),
    },
    warnings,
    skippedTypes: Array.from(skippedTypesSet),
  };
}

/**
 * Encodes a QuizDeck to binary ClassQuizArchive (.cqa) matching eximport.py.
 */
export function encodeCqa(deck: QuizDeck): Uint8Array {
  const imageBlocks: Array<{ key: string; bytes: Uint8Array }> = [];

  const exportQuestions = deck.questions.map((q, idx) => {
    let imageRef: number | null = null;
    if (q.image) {
      const parsed = parseDataImageUrl(q.image);
      if (parsed) {
        imageRef = idx;
        imageBlocks.push({ key: String(idx), bytes: parsed.bytes });
      }
    }
    const cleanAnswers =
      q.type === 'ORDER'
        ? (q.answers as OrderAnswer[]).map((a, aIdx) => ({
            answer: a.answer,
            ...(a.color ? { color: a.color } : {}),
            id: aIdx,
          }))
        : q.answers;

    return {
      question: q.question,
      time: clampTimeSec(q.time),
      type: q.type,
      answers: cleanAnswers,
      image: imageRef,
      hide_results: q.hide_results === true,
      score_multiplier: q.score_multiplier ?? 1,
      ...(q.explanation ? { explanation: q.explanation } : {}),
    };
  });

  let coverRef: string | null = null;
  if (deck.cover_image) {
    const parsedCover = parseDataImageUrl(deck.cover_image);
    if (parsedCover) {
      coverRef = '-1';
      imageBlocks.push({ key: '-1', bytes: parsedCover.bytes });
    }
  }

  const now = new Date().toISOString();
  const payload = {
    public: false,
    title: deck.title.trim() || 'Bộ đề trắc nghiệm',
    description: deck.description.trim(),
    created_at: deck.created_at || now,
    updated_at: now,
    questions: exportQuestions,
    cover_image: coverRef,
    ...(deck.background_color ? { background_color: deck.background_color } : {}),
  };

  const jsonUtf8 = new TextEncoder().encode(JSON.stringify(payload));
  const gzipped = gzipSync(jsonUtf8, { level: 9 });

  const parts: Uint8Array[] = [gzipped, QUIZ_DELIMITER];
  const encoder = new TextEncoder();
  for (const block of imageBlocks) {
    parts.push(IMAGE_DELIMITER, encoder.encode(block.key), IMAGE_INDEX_DELIMITER, block.bytes);
  }
  return concatBytes(parts);
}
