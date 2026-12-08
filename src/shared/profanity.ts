// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { LIMITS } from './types';

// Exact whole-token blocklist (Vietnamese + English) designed to avoid false positives
// on ordinary Vietnamese student names (e.g. Phúc, Bích, Dung, Tùng, Hùng, Đạt).
const BLOCKED_EXACT_TOKENS = new Set<string>([
  'dm',
  'dcm',
  'dkm',
  'dmm',
  'vl',
  'vcl',
  'vkl',
  'clmm',
  'cmm',
  'cc',
  'cl',
  'dit',
  'du',
  'deo',
  'lon',
  'buoi',
  'cac',
  'cut',
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'dick',
  'pussy',
  'nigger',
  'faggot',
]);

const BLOCKED_PHRASES: readonly string[] = [
  'dit me',
  'du ma',
  'du me',
  'con cac',
  'cai lon',
  'mat day',
  'oc cho',
  'do ngu',
  'thang ngu',
  'con cho',
];

function stripDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

export function cleanDisplayName(raw: string): string {
  // Remove control chars, bidi overrides, zero-width chars
  return raw
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.MAX_NAME_LENGTH);
}

export function validateDisplayName(raw: string): { ok: true; name: string } | { ok: false; message: string } {
  const name = cleanDisplayName(raw);
  if (name.length < 1) {
    return { ok: false, message: 'Vui lòng nhập tên gọi hoặc biệt danh.' };
  }
  if (name.length > LIMITS.MAX_NAME_LENGTH) {
    return { ok: false, message: `Tên tối đa ${LIMITS.MAX_NAME_LENGTH} ký tự.` };
  }

  // Only inspect explicit profanity tokens (preserve legitimate Vietnamese words like "Lớn", "Dù", "Cắt" by checking diacritics on ambiguous words)
  const lower = name.toLocaleLowerCase('vi-VN');
  const folded = stripDiacritics(name).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  for (const phrase of BLOCKED_PHRASES) {
    if (` ${folded} `.includes(` ${phrase} `)) {
      return { ok: false, message: 'Tên hiển thị chưa phù hợp môi trường lớp học. Vui lòng đổi tên khác.' };
    }
  }

  const rawTokens = lower.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const SAFE_VI_ACCENTED = new Set(['lớn', 'lợn', 'dù', 'dự', 'dụ', 'dũ', 'dư', 'đủ', 'đũ', 'bưởi', 'buổi', 'các', 'cắt', 'cút', 'đeo', 'đèo', 'dẻo', 'dẽo']);

  for (const rawTok of rawTokens) {
    if (SAFE_VI_ACCENTED.has(rawTok)) continue;
    const fTok = stripDiacritics(rawTok);
    if (BLOCKED_EXACT_TOKENS.has(fTok)) {
      return { ok: false, message: 'Tên hiển thị chưa phù hợp môi trường lớp học. Vui lòng đổi tên khác.' };
    }
  }

  return { ok: true, name };
}
