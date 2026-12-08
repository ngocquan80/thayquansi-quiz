// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

export interface AnswerTileTheme {
  letter: string;
  symbol: string;
  symbolName: string;
  bg: string;
  bgHover: string;
  fg: string;
}

/**
 * High-contrast answer tile palette (every bg/fg pair verified >= 6.1:1 WCAG AA/AAA).
 * Paired with fixed geometric shapes so faded projectors and color-vision deficiency stay crisp.
 */
export const ANSWER_TILE_THEMES: readonly AnswerTileTheme[] = [
  { letter: 'A', symbol: '▲', symbolName: 'Tam giác', bg: '#B8292F', bgHover: '#992026', fg: '#FFFFFF' },
  { letter: 'B', symbol: '◆', symbolName: 'Hình thoi', bg: '#155799', bgHover: '#0F4378', fg: '#FFFFFF' },
  { letter: 'C', symbol: '●', symbolName: 'Hình tròn', bg: '#8A5300', bgHover: '#6F4200', fg: '#FFFFFF' },
  { letter: 'D', symbol: '■', symbolName: 'Hình vuông', bg: '#166B43', bgHover: '#105334', fg: '#FFFFFF' },
  { letter: 'E', symbol: '★', symbolName: 'Ngôi sao', bg: '#5B2E90', bgHover: '#482274', fg: '#FFFFFF' },
  { letter: 'F', symbol: '✚', symbolName: 'Dấu cộng', bg: '#0F6270', bgHover: '#0B4C57', fg: '#FFFFFF' },
] as const;

export function getTileTheme(index: number): AnswerTileTheme {
  return ANSWER_TILE_THEMES[index % ANSWER_TILE_THEMES.length]!;
}
