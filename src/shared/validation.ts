// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { parseDataImageUrl } from './cqa';
import {
  DEFAULT_ROOM_SETTINGS,
  LIMITS,
  QUESTION_TYPE_SHORT_LABELS,
  SUPPORTED_QUESTION_TYPES,
  type ABCDAnswer,
  type OrderAnswer,
  type QuizDeck,
  type QuizQuestion,
  type QuizQuestionType,
  type RoomSettings,
  type TextAnswer,
  type VotingAnswer,
} from './types';

export interface LiveDeckPayload {
  title: string;
  questions: QuizQuestion[];
  settings: RoomSettings;
}

export function sanitizeRoomSettings(raw: unknown): RoomSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_ROOM_SETTINGS };
  const o = raw as Record<string, unknown>;
  return {
    speedScoring: typeof o.speedScoring === 'boolean' ? o.speedScoring : DEFAULT_ROOM_SETTINGS.speedScoring,
    partialCheckScoring:
      typeof o.partialCheckScoring === 'boolean'
        ? o.partialCheckScoring
        : DEFAULT_ROOM_SETTINGS.partialCheckScoring,
    askStudentCode:
      typeof o.askStudentCode === 'boolean' ? o.askStudentCode : DEFAULT_ROOM_SETTINGS.askStudentCode,
    showAnswersOnPhone:
      typeof o.showAnswersOnPhone === 'boolean'
        ? o.showAnswersOnPhone
        : DEFAULT_ROOM_SETTINGS.showAnswersOnPhone,
  };
}

export function validateQuizDeckForLive(
  raw: unknown,
): { ok: true; payload: LiveDeckPayload; totalMediaBytes: number } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Dữ liệu bộ đề không hợp lệ.' };
  }
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, LIMITS.MAX_TITLE_LENGTH) : '';
  if (!title) {
    return { ok: false, message: 'Vui lòng đặt tiêu đề bộ đề trước khi mở phòng.' };
  }
  if (!Array.isArray(obj.questions) || obj.questions.length === 0) {
    return { ok: false, message: 'Bộ đề cần có ít nhất 1 câu hỏi.' };
  }
  if (obj.questions.length > LIMITS.MAX_LIVE_QUESTIONS) {
    return { ok: false, message: `Phòng Live hỗ trợ tối đa ${LIMITS.MAX_LIVE_QUESTIONS} câu hỏi.` };
  }

  let totalMediaBytes = 0;
  const cleanQuestions: QuizQuestion[] = [];

  for (let i = 0; i < obj.questions.length; i++) {
    const qRaw = obj.questions[i];
    if (!qRaw || typeof qRaw !== 'object' || Array.isArray(qRaw)) {
      return { ok: false, message: `Câu ${i + 1} không đúng định dạng.` };
    }
    const q = qRaw as Record<string, unknown>;
    const qType = typeof q.type === 'string' ? (q.type.toUpperCase() as QuizQuestionType) : 'ABCD';
    if (!SUPPORTED_QUESTION_TYPES.includes(qType)) {
      return { ok: false, message: `Câu ${i + 1} có dạng "${String(q.type)}" không được hỗ trợ.` };
    }
    const questionText =
      typeof q.question === 'string' ? q.question.trim().slice(0, LIMITS.MAX_QUESTION_TEXT_LENGTH) : '';
    if (!questionText) {
      return { ok: false, message: `Câu ${i + 1} đang bị trống nội dung câu hỏi.` };
    }
    const timeNum = Number(q.time);
    const time = String(
      Number.isFinite(timeNum)
        ? Math.max(LIMITS.MIN_TIME_SEC, Math.min(LIMITS.MAX_TIME_SEC, Math.round(timeNum)))
        : LIMITS.DEFAULT_TIME_SEC,
    );

    if (!Array.isArray(q.answers)) {
      return { ok: false, message: `Câu ${i + 1} thiếu đáp án.` };
    }

    let answers: QuizQuestion['answers'];
    if (qType === 'ABCD' || qType === 'CHECK') {
      const candidateItems = q.answers
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && !Array.isArray(a)));
      const list: ABCDAnswer[] = [];
      for (const a of candidateItems) {
        const answerText = String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH);
        if (!answerText) continue;
        if (a.right !== undefined && typeof a.right !== 'boolean') {
          return {
            ok: false,
            message: `Câu ${i + 1} có giá trị đánh dấu đáp án đúng không hợp lệ (chỉ chấp nhận true/false).`,
          };
        }
        list.push({
          answer: answerText,
          right: a.right === true,
        });
      }
      if (list.length < LIMITS.MIN_OPTIONS_CHOICE) {
        return { ok: false, message: `Câu ${i + 1} cần ít nhất 2 lựa chọn.` };
      }
      const rightCount = list.filter((a) => a.right).length;
      if (rightCount === 0) {
        return { ok: false, message: `Câu ${i + 1} chưa chọn đáp án đúng.` };
      }
      if (qType === 'ABCD' && rightCount > 1) {
        return {
          ok: false,
          message: `Câu ${i + 1} (Trắc nghiệm 1 đáp án) đang có ${rightCount} đáp án đúng. Vui lòng giữ đúng 1 đáp án hoặc đổi sang dạng Chọn nhiều (CHECK).`,
        };
      }
      answers = list;
    } else if (qType === 'TEXT') {
      const candidateItems = q.answers
        .slice(0, 12)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && !Array.isArray(a)));
      const list: TextAnswer[] = [];
      for (const a of candidateItems) {
        const answerText = String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH);
        if (!answerText) continue;
        if (a.case_sensitive !== undefined && typeof a.case_sensitive !== 'boolean') {
          return {
            ok: false,
            message: `Câu ${i + 1} (Trả lời ngắn) có tùy chọn phân biệt HOA/thường không hợp lệ.`,
          };
        }
        list.push({
          answer: answerText,
          case_sensitive: a.case_sensitive === true,
        });
      }
      if (list.length < 1) {
        return { ok: false, message: `Câu ${i + 1} (Trả lời ngắn) cần ít nhất 1 đáp án đúng.` };
      }
      answers = list;
    } else if (qType === 'VOTING') {
      const list: VotingAnswer[] = q.answers
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a) => ({
          answer: String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
        }))
        .filter((a) => a.answer.length > 0);
      if (list.length < LIMITS.MIN_OPTIONS_CHOICE) {
        return { ok: false, message: `Câu ${i + 1} (Bình chọn) cần ít nhất 2 phương án.` };
      }
      answers = list;
    } else {
      const list: OrderAnswer[] = q.answers
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a, idx) => ({
          answer: String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
          id: idx,
        }))
        .filter((a) => a.answer.length > 0);
      if (list.length < LIMITS.MIN_OPTIONS_CHOICE) {
        return { ok: false, message: `Câu ${i + 1} (Sắp xếp) cần ít nhất 2 mục.` };
      }
      answers = list;
    }

    let safeImage: string | null = null;
    if (typeof q.image === 'string' && q.image.trim().length > 0) {
      const parsed = parseDataImageUrl(q.image);
      if (!parsed) {
        return {
          ok: false,
          message: `Ảnh ở câu ${i + 1} không hợp lệ (chỉ chấp nhận JPEG/PNG/WebP/GIF, không nhận SVG).`,
        };
      }
      if (parsed.bytes.length > LIMITS.MAX_SINGLE_IMAGE_BYTES) {
        return {
          ok: false,
          message: `Ảnh ở câu ${i + 1} vượt quá 250 KiB sau nén. Vui lòng chọn ảnh nhẹ hơn.`,
        };
      }
      totalMediaBytes += parsed.bytes.length;
      if (totalMediaBytes > LIMITS.MAX_LIVE_TOTAL_MEDIA_BYTES) {
        return {
          ok: false,
          message: 'Tổng dung lượng ảnh trong phòng Live vượt quá 5 MiB. Vui lòng bớt ảnh hoặc dùng chế độ Chiếu lớp ngoại tuyến.',
        };
      }
      safeImage = q.image.trim();
    }

    const explanation =
      typeof q.explanation === 'string' && q.explanation.trim()
        ? q.explanation.trim().slice(0, LIMITS.MAX_EXPLANATION_LENGTH)
        : undefined;

    const mult =
      typeof q.score_multiplier === 'number' && Number.isFinite(q.score_multiplier) && q.score_multiplier > 0 && q.score_multiplier <= 3
        ? q.score_multiplier
        : 1;

    cleanQuestions.push({
      id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 40) : `q_${i}`,
      question: questionText,
      time,
      type: qType,
      answers,
      image: safeImage,
      ...(explanation ? { explanation } : {}),
      score_multiplier: mult,
    });
  }

  return {
    ok: true,
    payload: {
      title,
      questions: cleanQuestions,
      settings: sanitizeRoomSettings(obj.settings),
    },
    totalMediaBytes,
  };
}

export function sanitizeImportedJsonDeck(
  raw: unknown,
  fallbackTitle: string,
): { ok: true; deck: QuizDeck; warnings: string[] } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'Tệp JSON không phải là một đối tượng bộ đề hợp lệ.' };
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.questions) || obj.questions.length === 0) {
    return { ok: false, message: 'Tệp JSON không chứa danh sách câu hỏi hợp lệ.' };
  }

  const warnings: string[] = [];
  const cleanQuestions: QuizQuestion[] = [];
  const limit = Math.min(obj.questions.length, LIMITS.MAX_IMPORT_QUESTIONS);
  if (obj.questions.length > LIMITS.MAX_IMPORT_QUESTIONS) {
    warnings.push(`Chỉ nhập tối đa ${LIMITS.MAX_IMPORT_QUESTIONS} câu đầu tiên.`);
  }

  for (let i = 0; i < limit; i++) {
    const qRaw = obj.questions[i];
    if (!qRaw || typeof qRaw !== 'object' || Array.isArray(qRaw)) {
      warnings.push(`Bỏ qua câu ${i + 1}: sai định dạng.`);
      continue;
    }
    const q = qRaw as Record<string, unknown>;
    const qType = typeof q.type === 'string' ? (q.type.toUpperCase() as QuizQuestionType) : 'ABCD';
    if (!SUPPORTED_QUESTION_TYPES.includes(qType)) {
      warnings.push(`Bỏ qua câu ${i + 1}: dạng "${String(q.type)}" không được hỗ trợ.`);
      continue;
    }
    const questionText =
      typeof q.question === 'string' ? q.question.trim().slice(0, LIMITS.MAX_QUESTION_TEXT_LENGTH) : '';
    if (!questionText) {
      warnings.push(`Bỏ qua câu ${i + 1}: trống nội dung câu hỏi.`);
      continue;
    }
    if (!Array.isArray(q.answers)) {
      warnings.push(`Bỏ qua câu ${i + 1}: thiếu đáp án.`);
      continue;
    }

    const timeNum = Number(q.time);
    const time = String(
      Number.isFinite(timeNum)
        ? Math.max(LIMITS.MIN_TIME_SEC, Math.min(LIMITS.MAX_TIME_SEC, Math.round(timeNum)))
        : LIMITS.DEFAULT_TIME_SEC,
    );

    let answers: QuizQuestion['answers'];
    if (qType === 'ABCD' || qType === 'CHECK') {
      let hadInvalidRightType = false;
      const list: ABCDAnswer[] = [];
      for (const rawAns of q.answers.slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)) {
        if (!rawAns || typeof rawAns !== 'object' || Array.isArray(rawAns)) continue;
        const a = rawAns as Record<string, unknown>;
        const answerText = String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH);
        if (!answerText) continue;
        if (a.right !== undefined && typeof a.right !== 'boolean') {
          hadInvalidRightType = true;
        }
        list.push({
          answer: answerText,
          right: a.right === true,
        });
      }
      if (list.length < LIMITS.MIN_OPTIONS_CHOICE) {
        warnings.push(`Bỏ qua câu ${i + 1}: cần ít nhất 2 lựa chọn.`);
        continue;
      }
      if (hadInvalidRightType) {
        warnings.push(
          `Câu ${i + 1}: có giá trị "right" không phải kiểu true/false — đã đặt về sai để thầy/cô kiểm tra lại.`,
        );
      }
      const rightCount = list.filter((a) => a.right).length;
      if (rightCount === 0) {
        warnings.push(
          `Câu ${i + 1}: chưa đánh dấu đáp án đúng — vui lòng chọn lại trong Trình soạn trước khi mở phòng Live.`,
        );
      } else if (qType === 'ABCD' && rightCount > 1) {
        warnings.push(
          `Câu ${i + 1} (ABCD): đang có ${rightCount} đáp án đúng — vui lòng chỉ giữ 1 đáp án đúng hoặc đổi sang dạng CHECK.`,
        );
      }
      answers = list;
    } else if (qType === 'TEXT') {
      let hadInvalidCaseType = false;
      const list: TextAnswer[] = [];
      for (const rawAns of q.answers.slice(0, 12)) {
        if (!rawAns || typeof rawAns !== 'object' || Array.isArray(rawAns)) continue;
        const a = rawAns as Record<string, unknown>;
        const answerText = String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH);
        if (!answerText) continue;
        if (a.case_sensitive !== undefined && typeof a.case_sensitive !== 'boolean') {
          hadInvalidCaseType = true;
        }
        list.push({
          answer: answerText,
          case_sensitive: a.case_sensitive === true,
        });
      }
      if (list.length < 1) {
        warnings.push(`Bỏ qua câu ${i + 1}: thiếu đáp án trả lời ngắn.`);
        continue;
      }
      if (hadInvalidCaseType) {
        warnings.push(`Câu ${i + 1} (Trả lời ngắn): trường phân biệt HOA/thường không hợp lệ, đã đặt về không phân biệt.`);
      }
      answers = list;
    } else if (qType === 'VOTING') {
      const list: VotingAnswer[] = q.answers
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && !Array.isArray(a)))
        .map((a) => ({
          answer: String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
        }))
        .filter((a) => a.answer.length > 0);
      if (list.length < LIMITS.MIN_OPTIONS_CHOICE) {
        warnings.push(`Bỏ qua câu ${i + 1}: cần ít nhất 2 phương án bình chọn.`);
        continue;
      }
      answers = list;
    } else {
      const list: OrderAnswer[] = q.answers
        .slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && !Array.isArray(a)))
        .map((a, idx) => ({
          answer: String(a.answer ?? '').trim().slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
          id: idx,
        }))
        .filter((a) => a.answer.length > 0);
      if (list.length < LIMITS.MIN_OPTIONS_CHOICE) {
        warnings.push(`Bỏ qua câu ${i + 1}: cần ít nhất 2 mục sắp xếp.`);
        continue;
      }
      answers = list;
    }

    let safeImage: string | null = null;
    if (typeof q.image === 'string' && q.image.trim().length > 0) {
      const parsed = parseDataImageUrl(q.image);
      if (!parsed) {
        warnings.push(`Câu ${i + 1}: đã loại bỏ ảnh không hợp lệ (chỉ chấp nhận JPEG/PNG/WebP/GIF, chặn SVG/URL ngoài).`);
      } else if (parsed.bytes.length > LIMITS.MAX_IMPORT_IMAGE_BYTES) {
        warnings.push(`Câu ${i + 1}: đã bỏ ảnh vượt quá 10 MiB.`);
      } else {
        safeImage = q.image.trim();
      }
    }

    const explanation =
      typeof q.explanation === 'string' && q.explanation.trim()
        ? q.explanation.trim().slice(0, LIMITS.MAX_EXPLANATION_LENGTH)
        : undefined;

    const mult =
      typeof q.score_multiplier === 'number' &&
      Number.isFinite(q.score_multiplier) &&
      q.score_multiplier > 0 &&
      q.score_multiplier <= 3
        ? q.score_multiplier
        : 1;

    cleanQuestions.push({
      id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 40) : `q_${cleanQuestions.length + 1}`,
      question: questionText,
      time,
      type: qType,
      answers,
      image: safeImage,
      ...(explanation ? { explanation } : {}),
      score_multiplier: mult,
    });
  }

  if (cleanQuestions.length === 0) {
    return { ok: false, message: 'Không tìm thấy câu hỏi hợp lệ nào trong tệp JSON.' };
  }

  const now = new Date().toISOString();
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim().slice(0, LIMITS.MAX_TITLE_LENGTH)
      : fallbackTitle.trim().slice(0, LIMITS.MAX_TITLE_LENGTH) || 'Bộ đề nhập từ JSON';
  const description =
    typeof obj.description === 'string' ? obj.description.trim().slice(0, LIMITS.MAX_DESC_LENGTH) : '';

  return {
    ok: true,
    deck: {
      id: `deck_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36)}`,
      title,
      description,
      public: false,
      questions: cleanQuestions,
      cover_image: null,
      created_at: now,
      updated_at: now,
    },
    warnings,
  };
}

export interface DeckAnswerKeyIssue {
  index: number;
  message: string;
}

/**
 * Inspects a deck in the editor for missing or conflicting answer keys
 * so teachers receive immediate visual guidance before launching a Live room.
 */
export function findDeckAnswerKeyIssues(questions: readonly QuizQuestion[]): DeckAnswerKeyIssue[] {
  const issues: DeckAnswerKeyIssue[] = [];
  questions.forEach((q, idx) => {
    if (q.type === 'ABCD' || q.type === 'CHECK') {
      const opts = (q.answers as ABCDAnswer[]).filter((a) => a.answer.trim().length > 0);
      const rightCount = opts.filter((a) => a.right === true).length;
      if (rightCount === 0) {
        issues.push({
          index: idx,
          message: `Câu ${idx + 1} (${QUESTION_TYPE_SHORT_LABELS[q.type]}): chưa chọn đáp án đúng.`,
        });
      } else if (q.type === 'ABCD' && rightCount > 1) {
        issues.push({
          index: idx,
          message: `Câu ${idx + 1} (1 đáp án): có ${rightCount} đáp án đúng, chỉ giữ 1 đáp án hoặc đổi sang Chọn nhiều.`,
        });
      }
    } else if (q.type === 'TEXT') {
      const opts = (q.answers as TextAnswer[]).filter((a) => a.answer.trim().length > 0);
      if (opts.length === 0) {
        issues.push({
          index: idx,
          message: `Câu ${idx + 1} (Điền ngắn): chưa nhập đáp án đúng được chấp nhận.`,
        });
      }
    }
  });
  return issues;
}

export function createEmptyDeck(title = 'Bộ đề mới'): QuizDeck {
  const now = new Date().toISOString();
  return {
    id: `deck_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36)}`,
    title,
    description: '',
    public: false,
    cover_image: null,
    created_at: now,
    updated_at: now,
    questions: [
      {
        id: `q_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : '1'}`,
        type: 'ABCD',
        time: String(LIMITS.DEFAULT_TIME_SEC),
        question: '',
        answers: [
          { answer: '', right: true },
          { answer: '', right: false },
          { answer: '', right: false },
          { answer: '', right: false },
        ],
        image: null,
      },
    ],
  };
}
