// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { LIMITS } from './types';

// Exact whole-token blocklist (diacritic-folded) containing only unambiguous profanity.
// 2-letter acronyms that collide with Vietnamese class/subject codes (vl, cl, cc, dm)
// and ambiguous Vietnamese words (du, cut, lon, buoi, cac, deo) are intentionally excluded
// here and handled via BLOCKED_ACCENTED_TOKENS / BLOCKED_PHRASES below so real student names
// and class labels (e.g. Nguyễn Du, Phạm Văn Dữ, Cụt, 10A1 - VL, 10 CL, Nhóm DM) are allowed.
const BLOCKED_EXACT_TOKENS = new Set<string>([
  'dcm',
  'dkm',
  'dmm',
  'vcl',
  'vkl',
  'clmm',
  'cmm',
  'dit',
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'dick',
  'pussy',
  'nigger',
  'faggot',
]);

// Ambiguous Vietnamese words are blocked only when written with explicit profane diacritics.
const BLOCKED_ACCENTED_TOKENS = new Set<string>([
  'đm',
  'đụ',
  'đéo',
  'lồn',
  'buồi',
  'cặc',
  'cứt',
]);

// Ambiguous Vietnamese phrases checked WITH diacritics (so "Con đi học" is never blocked).
const BLOCKED_ACCENTED_PHRASES: readonly string[] = ['con đĩ'];

const BLOCKED_PHRASES: readonly string[] = [
  'dit me',
  'dit cu',
  'dit con',
  'du ma',
  'du me',
  'dm teacher',
  'dm thay',
  'dm co',
  'dm may',
  'dm tao',
  'dm bon',
  'dm tui',
  'dm chung',
  'dm lop',
  'dm truong',
  'dm hoc',
  'con cac',
  'cai lon',
  'an cut',
  'mat day',
  'oc cho',
  'do ngu',
  'thang ngu',
  'con cho',
  'do cho',
  'thang cho',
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
  const accentedNorm = lower.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const folded = stripDiacritics(name).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  for (const phrase of BLOCKED_ACCENTED_PHRASES) {
    if (` ${accentedNorm} `.includes(` ${phrase} `)) {
      return { ok: false, message: 'Tên hiển thị chưa phù hợp môi trường lớp học. Vui lòng đổi tên khác.' };
    }
  }

  for (const phrase of BLOCKED_PHRASES) {
    if (` ${folded} `.includes(` ${phrase} `)) {
      return { ok: false, message: 'Tên hiển thị chưa phù hợp môi trường lớp học. Vui lòng đổi tên khác.' };
    }
  }

  const rawTokens = lower.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

  for (const rawTok of rawTokens) {
    if (BLOCKED_ACCENTED_TOKENS.has(rawTok)) {
      return { ok: false, message: 'Tên hiển thị chưa phù hợp môi trường lớp học. Vui lòng đổi tên khác.' };
    }
    const fTok = stripDiacritics(rawTok);
    if (BLOCKED_EXACT_TOKENS.has(fTok)) {
      return { ok: false, message: 'Tên hiển thị chưa phù hợp môi trường lớp học. Vui lòng đổi tên khác.' };
    }
  }

  return { ok: true, name };
}
