// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Zero-server Excel (.xlsx) template generator, importer, and formula-safe results exporter.

import readXlsxFile from 'read-excel-file';
import writeXlsxFile from 'write-excel-file/browser';
import { parseChoiceAnswerKey } from '../../shared/quick-paste';
import { sanitizeSpreadsheetCell } from '../../shared/scoring';
import {
  LIMITS,
  type ABCDAnswer,
  type OrderAnswer,
  type QuizQuestion,
  type QuizQuestionType,
  type RoomExportPayload,
  type TextAnswer,
  type VotingAnswer,
} from '../../shared/types';

export interface ExcelImportResult {
  questions: QuizQuestion[];
  errors: string[];
}

export async function downloadExcelTemplate(): Promise<void> {
  const header = [
    { value: 'Dạng (ABCD/CHECK/TEXT/VOTING/ORDER)', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Câu hỏi (hỗ trợ KaTeX $...$)', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Thời gian (giây)', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Đáp án A', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Đáp án B', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Đáp án C', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Đáp án D', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Đáp án đúng (A / A,C / chữ cách bởi |)', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Giải thích (không bắt buộc)', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
  ];

  const sampleRows = [
    [
      { value: 'ABCD' },
      { value: 'Đơn vị đo lực trong hệ SI là gì?' },
      { value: 20, type: Number },
      { value: 'Kilôgam (kg)' },
      { value: 'Niutơn (N)' },
      { value: 'Mét trên giây (m/s)' },
      { value: 'Jun (J)' },
      { value: 'B' },
      { value: 'Lực có đơn vị là niutơn (N).' },
    ],
    [
      { value: 'CHECK' },
      { value: 'Chọn các đại lượng vectơ:' },
      { value: 25, type: Number },
      { value: 'Vận tốc' },
      { value: 'Quãng đường' },
      { value: 'Gia tốc' },
      { value: 'Thời gian' },
      { value: 'A, C' },
      { value: 'Vận tốc và gia tốc có hướng.' },
    ],
    [
      { value: 'TEXT' },
      { value: 'Tính $a = F/m$ với $F = 12\\,\\text{N}, m = 3\\,\\text{kg}$:' },
      { value: 25, type: Number },
      { value: '' },
      { value: '' },
      { value: '' },
      { value: '' },
      { value: '4 | 4,0 | 4.0' },
      { value: '12 chia 3 bằng 4 m/s².' },
    ],
    [
      { value: 'ORDER' },
      { value: 'Sắp xếp thứ tự đúng (gõ từ A -> D theo đúng trình tự):' },
      { value: 30, type: Number },
      { value: 'Bước 1: Đặt vấn đề' },
      { value: 'Bước 2: Giả thuyết' },
      { value: 'Bước 3: Thí nghiệm' },
      { value: 'Bước 4: Kết luận' },
      { value: '' },
      { value: 'Hệ thống sẽ tự xáo trộn khi HS chơi.' },
    ],
    [
      { value: 'VOTING' },
      { value: 'Em thấy bài học hôm nay thế nào?' },
      { value: 15, type: Number },
      { value: 'Rất dễ hiểu' },
      { value: 'Bình thường' },
      { value: 'Cần thêm ví dụ' },
      { value: '' },
      { value: '' },
      { value: 'Câu bình chọn không tính điểm.' },
    ],
  ];

  await writeXlsxFile([header, ...sampleRows], {
    sheet: 'CauHoi',
    columns: [
      { width: 16 },
      { width: 42 },
      { width: 14 },
      { width: 22 },
      { width: 22 },
      { width: 22 },
      { width: 22 },
      { width: 24 },
      { width: 32 },
    ],
  }).toFile('mau-de-quiz-thayquansi.xlsx');
}

function cellText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

export function parseExcelRows(rows: ReadonlyArray<ReadonlyArray<unknown>>): ExcelImportResult {
  if (rows.length < 2) {
    return { questions: [], errors: ['Tệp Excel chưa có dữ liệu câu hỏi (cần ít nhất 1 dòng dưới tiêu đề).'] };
  }

  const questions: QuizQuestion[] = [];
  const errors: string[] = [];

  for (let r = 1; r < Math.min(rows.length, LIMITS.MAX_IMPORT_QUESTIONS + 1); r++) {
    const row = rows[r] ?? [];
    const rawTypeCell = cellText(row[0]).toUpperCase();
    const stem = cellText(row[1]).slice(0, LIMITS.MAX_QUESTION_TEXT_LENGTH);
    if (!rawTypeCell && !stem) continue;
    const rawType = rawTypeCell || 'ABCD';
    if (!stem) {
      errors.push(`Dòng ${r + 1}: Thiếu nội dung câu hỏi.`);
      continue;
    }

    const typeMap: Record<string, QuizQuestionType> = {
      ABCD: 'ABCD',
      MCQ: 'ABCD',
      'TRẮC NGHIỆM': 'ABCD',
      'ĐÚNG SAI': 'ABCD',
      CHECK: 'CHECK',
      MULTI: 'CHECK',
      'CHỌN NHIỀU': 'CHECK',
      TEXT: 'TEXT',
      SHORT: 'TEXT',
      'TRẢ LỜI NGẮN': 'TEXT',
      'ĐIỀN NGẮN': 'TEXT',
      VOTING: 'VOTING',
      POLL: 'VOTING',
      'BÌNH CHỌN': 'VOTING',
      ORDER: 'ORDER',
      'SẮP XẾP': 'ORDER',
    };
    const qType = typeMap[rawType];
    if (!qType) {
      errors.push(`Dòng ${r + 1}: Dạng "${rawType}" không hợp lệ (chấp nhận ABCD, CHECK, TEXT, VOTING, ORDER).`);
      continue;
    }

    const timeVal = Number(cellText(row[2]));
    const time = String(
      Number.isFinite(timeVal) && timeVal > 0
        ? Math.max(LIMITS.MIN_TIME_SEC, Math.min(LIMITS.MAX_TIME_SEC, Math.round(timeVal)))
        : LIMITS.DEFAULT_TIME_SEC,
    );

    const optTexts = [cellText(row[3]), cellText(row[4]), cellText(row[5]), cellText(row[6])]
      .map((s) => s.slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH))
      .filter((s) => s.length > 0);
    const keyRaw = cellText(row[7]);
    const explanation = cellText(row[8]).slice(0, LIMITS.MAX_EXPLANATION_LENGTH) || undefined;
    const id = `xl_${crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : r}`;

    if (qType === 'TEXT') {
      const accepted: TextAnswer[] = keyRaw
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 12)
        .map((answer) => ({ answer: answer.slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH), case_sensitive: false }));
      if (accepted.length === 0) {
        errors.push(`Dòng ${r + 1}: Câu TEXT thiếu đáp án ở cột H.`);
        continue;
      }
      questions.push({ id, type: 'TEXT', question: stem, time, answers: accepted, image: null, ...(explanation ? { explanation } : {}) });
      continue;
    }

    if (optTexts.length < 2) {
      errors.push(`Dòng ${r + 1}: Cần ít nhất 2 phương án ở các cột D–G.`);
      continue;
    }

    if (qType === 'VOTING') {
      const ans: VotingAnswer[] = optTexts.map((answer) => ({ answer }));
      questions.push({ id, type: 'VOTING', question: stem, time, answers: ans, image: null, ...(explanation ? { explanation } : {}) });
      continue;
    }

    if (qType === 'ORDER') {
      const ans: OrderAnswer[] = optTexts.map((answer, idx) => ({ answer, id: idx }));
      questions.push({ id, type: 'ORDER', question: stem, time, answers: ans, image: null, ...(explanation ? { explanation } : {}) });
      continue;
    }

    // ABCD / CHECK
    const rawOptsWithLetter = [
      { letter: 'A', text: cellText(row[3]) },
      { letter: 'B', text: cellText(row[4]) },
      { letter: 'C', text: cellText(row[5]) },
      { letter: 'D', text: cellText(row[6]) },
    ].filter((x) => x.text.length > 0);

    const keyTokens = parseChoiceAnswerKey(keyRaw, { maxLetter: 'D', allowDigits: true });

    const abcd: ABCDAnswer[] = rawOptsWithLetter.map((o) => ({
      answer: o.text.slice(0, LIMITS.MAX_ANSWER_TEXT_LENGTH),
      right: keyTokens.has(o.letter),
    }));

    const rightCount = abcd.filter((a) => a.right).length;
    if (rightCount === 0) {
      errors.push(`Dòng ${r + 1}: Chưa ghi đáp án đúng (A/B/C/D) ở cột H.`);
      continue;
    }

    questions.push({
      id,
      type: qType === 'CHECK' || rightCount > 1 ? 'CHECK' : 'ABCD',
      question: stem,
      time,
      answers: abcd,
      image: null,
      ...(explanation ? { explanation } : {}),
    });
  }

  return { questions, errors };
}

export async function importExcelQuestions(file: File): Promise<ExcelImportResult> {
  if (file.size > 10 * 1024 * 1024) {
    return { questions: [], errors: ['Tệp Excel vượt quá 10 MiB.'] };
  }
  const rows = await readXlsxFile(file);
  return parseExcelRows(rows);
}

export async function exportResultsToExcel(payload: RoomExportPayload): Promise<void> {
  const sorted = [...payload.players].sort((a, b) => b.score - a.score || b.correctCount - a.correctCount);
  const ansMap = new Map<string, string>();
  for (const a of payload.answers) {
    const mark = a.isCorrect === null ? '' : a.isCorrect ? ' [Đúng]' : ' [Sai]';
    ansMap.set(`${a.playerId}:${a.questionIndex}`, `${a.answerDisplay}${mark} (${a.points}đ)`);
  }

  const headerRow = [
    { value: 'Hạng', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Tên hiển thị', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Tổng điểm', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Số câu đúng', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    ...payload.questions.map((q) => ({
      value: `Câu ${q.index + 1}`,
      fontWeight: 'bold' as const,
      backgroundColor: '#1E3A5F',
      textColor: '#FFFFFF',
    })),
  ];

  const dataRows = sorted.map((p, idx) => [
    { value: idx + 1, type: Number },
    { value: sanitizeSpreadsheetCell(p.name), type: String },
    { value: p.score, type: Number },
    { value: p.correctCount, type: Number },
    ...payload.questions.map((q) => ({
      value: sanitizeSpreadsheetCell(ansMap.get(`${p.id}:${q.index}`) ?? '—'),
      type: String,
    })),
  ]);

  const qHeader = [
    { value: 'STT', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Dạng', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
    { value: 'Nội dung câu hỏi', fontWeight: 'bold' as const, backgroundColor: '#1E3A5F', textColor: '#FFFFFF' },
  ];
  const qRows = payload.questions.map((q) => [
    { value: q.index + 1, type: Number },
    { value: q.type, type: String },
    { value: sanitizeSpreadsheetCell(q.question), type: String },
  ]);

  const slug = payload.title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 40) || 'ket-qua-quiz';

  await writeXlsxFile([
    {
      sheet: 'BangDiem',
      data: [headerRow, ...dataRows],
      columns: [
        { width: 8 },
        { width: 26 },
        { width: 14 },
        { width: 14 },
        ...payload.questions.map(() => ({ width: 24 })),
      ],
    },
    {
      sheet: 'DanhSachCauHoi',
      data: [qHeader, ...qRows],
      columns: [{ width: 8 }, { width: 12 }, { width: 64 }],
    },
  ]).toFile(`ket-qua-${slug}-${payload.pin}.xlsx`);
}
