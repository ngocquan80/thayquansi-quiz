// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import { QUICK_PASTE_PLACEHOLDER, parseQuickPaste } from '../src/shared/quick-paste';
import type { ABCDAnswer, OrderAnswer, TextAnswer } from '../src/shared/types';

describe('Vietnamese Quick-Paste parser', () => {
  it('parses built-in 5-type placeholder cleanly with 0 errors', () => {
    const res = parseQuickPaste(QUICK_PASTE_PLACEHOLDER);
    expect(res.errors).toHaveLength(0);
    expect(res.questions).toHaveLength(5);
    expect(res.questions.map((q) => q.type)).toEqual(['ABCD', 'CHECK', 'TEXT', 'ORDER', 'VOTING']);

    const q1Ans = res.questions[0]!.answers as ABCDAnswer[];
    expect(q1Ans[1]!.right).toBe(true);
    expect(res.questions[0]!.explanation).toContain('niutơn');

    expect(res.questions[1]!.time).toBe('30');
    const q2Ans = res.questions[1]!.answers as ABCDAnswer[];
    expect(q2Ans.filter((a) => a.right)).toHaveLength(2);

    const q3Ans = res.questions[2]!.answers as TextAnswer[];
    expect(q3Ans.map((a) => a.answer)).toEqual(['9,8', '9.8', '9,81', '9.81']);

    const q4Ans = res.questions[3]!.answers as OrderAnswer[];
    expect(q4Ans).toHaveLength(4);
  });

  it('supports footer "Đáp án: A, C" without blank lines between Câu blocks', () => {
    const text = `Câu 1: Thủ đô Việt Nam là?
A. TP.HCM
B. Hà Nội
C. Đà Nẵng
Đáp án: B
Câu 2: Chọn số nguyên tố:
A. 2
B. 4
C. 5
D. 9
Đáp án: A, C`;
    const res = parseQuickPaste(text);
    expect(res.errors).toHaveLength(0);
    expect(res.questions).toHaveLength(2);
    expect(res.questions[0]!.type).toBe('ABCD');
    expect((res.questions[0]!.answers as ABCDAnswer[])[1]!.right).toBe(true);
    expect(res.questions[1]!.type).toBe('CHECK');
    expect((res.questions[1]!.answers as ABCDAnswer[]).map((a) => a.right)).toEqual([true, false, true, false]);
  });

  it('preserves KaTeX formulas and reports accurate line number on missing answer key', () => {
    const text = `Câu 1: Tính $x = \\dfrac{10}{2}$:
A. 3
B. 5
C. 7`;
    const res = parseQuickPaste(text);
    expect(res.questions).toHaveLength(0);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]!.line).toBe(1);
    expect(res.errors[0]!.message).toContain('Chưa đánh dấu đáp án đúng');
  });
});
