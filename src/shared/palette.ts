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
 * Drafting Paper & Blueprint Ink v3 high-contrast answer tile palette.
 * 0% UI red, 0% pure black; every bg/fg pair verified >= 7.11:1 (WCAG 2.2 AAA)
 * and paired with fixed geometric shapes for faded projectors & color-vision deficiency.
 */
export const ANSWER_TILE_THEMES: readonly AnswerTileTheme[] = [
  { letter: 'A', symbol: '▲', symbolName: 'Tam giác', bg: '#124E96', bgHover: '#0B3970', fg: '#FFFFFF' },
  { letter: 'B', symbol: '◆', symbolName: 'Hình thoi', bg: '#0D5F66', bgHover: '#09474D', fg: '#FFFFFF' },
  { letter: 'C', symbol: '●', symbolName: 'Hình tròn', bg: '#6E5423', bgHover: '#523E18', fg: '#FFFFFF' },
  { letter: 'D', symbol: '■', symbolName: 'Hình vuông', bg: '#343D4B', bgHover: '#18202B', fg: '#FFFFFF' },
  { letter: 'E', symbol: '★', symbolName: 'Ngôi sao', bg: '#0B3970', bgHover: '#07274E', fg: '#FFFFFF' },
  { letter: 'F', symbol: '✚', symbolName: 'Dấu cộng', bg: '#523E18', bgHover: '#3D2E11', fg: '#FFFFFF' },
] as const;

export function getTileTheme(index: number): AnswerTileTheme {
  return ANSWER_TILE_THEMES[index % ANSWER_TILE_THEMES.length]!;
}
