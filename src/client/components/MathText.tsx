// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Safe plain-text + KaTeX renderer (trust: false, renders via DOM ref without raw HTML injection).

import { useEffect, useRef } from 'react';
import katex from 'katex';

interface Segment {
  kind: 'text' | 'inline' | 'display';
  value: string;
}

function splitMath(input: string): Segment[] {
  const out: Segment[] = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    if (match.index > last) {
      out.push({ kind: 'text', value: input.slice(last, match.index) });
    }
    if (match[1] !== undefined) {
      out.push({ kind: 'display', value: match[1] });
    } else if (match[2] !== undefined) {
      out.push({ kind: 'inline', value: match[2] });
    }
    last = re.lastIndex;
  }
  if (last < input.length) {
    out.push({ kind: 'text', value: input.slice(last) });
  }
  return out;
}

function KatexSpan({ expr, displayMode }: { expr: string; displayMode: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      katex.render(expr, el, {
        displayMode,
        throwOnError: false,
        trust: false,
        strict: 'ignore',
        maxSize: 10,
        maxExpand: 200,
      });
    } catch {
      el.textContent = displayMode ? `$$${expr}$$` : `$${expr}$`;
    }
  }, [expr, displayMode]);
  return <span ref={ref} className={displayMode ? 'math-display' : 'math-inline'} />;
}

export function MathText({ text, className }: { text: string; className?: string }) {
  if (!text.includes('$')) {
    return <span className={className}>{text}</span>;
  }
  const segments = splitMath(text);
  return (
    <span className={className}>
      {segments.map((seg, i) => {
        if (seg.kind === 'text') return <span key={i}>{seg.value}</span>;
        return <KatexSpan key={i} expr={seg.value} displayMode={seg.kind === 'display'} />;
      })}
    </span>
  );
}
