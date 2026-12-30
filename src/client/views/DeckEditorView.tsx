// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo, useRef, useState } from 'react';
import { getTileTheme } from '../../shared/palette';
import { QUICK_PASTE_PLACEHOLDER, parseQuickPaste } from '../../shared/quick-paste';
import {
  LIMITS,
  QUESTION_TYPE_LABELS,
  QUESTION_TYPE_SHORT_LABELS,
  SUPPORTED_QUESTION_TYPES,
  type ABCDAnswer,
  type OrderAnswer,
  type QuizDeck,
  type QuizQuestion,
  type QuizQuestionType,
  type TextAnswer,
  type VotingAnswer,
} from '../../shared/types';
import { findDeckAnswerKeyIssues } from '../../shared/validation';
import { MathText } from '../components/MathText';
import { downloadExcelTemplate, importExcelQuestions } from '../lib/excel';
import { compressImageFileToWebp } from '../lib/image';
import { buildStandalonePracticeHtml, triggerFileDownload } from '../lib/offline-html';
import { saveEditorDraft } from '../lib/storage';

type EditorTab = 'visual' | 'paste' | 'excel' | 'export';

interface DeckEditorViewProps {
  initialDeck: QuizDeck;
  initialTab?: EditorTab;
  initialActiveIdx?: number;
  initialPasteText?: string;
  initialDirty?: boolean;
  suspendDraftSave?: boolean;
  initialImportNotice?: string;
  initialWarnings?: string[];
  onDirtyChange?: (dirty: boolean) => void;
  onSave: (deck: QuizDeck) => Promise<void>;
  onBack: () => void;
  onLaunchLive: (deck: QuizDeck) => void;
  onOpenOffline: (deck: QuizDeck, mode: 'projector' | 'practice') => void;
  onExportCqa: (deck: QuizDeck) => void;
}

const BASE_TIME_OPTIONS = ['10', '15', '20', '25', '30', '45', '60', '90', '120'];
const EDITOR_TABS: readonly EditorTab[] = ['visual', 'paste', 'excel', 'export'];

const MATH_SNIPPETS: Array<{ id: string; label: string; insert: string; title: string; isVector?: boolean }> = [
  { id: 'inline', label: '$x$', insert: '$x$', title: 'Chèn công thức inline' },
  { id: 'frac', label: 'a/b', insert: '$\\dfrac{a}{b}$', title: 'Phân số' },
  { id: 'sqrt', label: '√x', insert: '$\\sqrt{x}$', title: 'Căn bậc hai' },
  { id: 'sup', label: 'x²', insert: '$x^2$', title: 'Lũy thừa / chỉ số trên' },
  { id: 'sub', label: 'x₁', insert: '$x_1$', title: 'Chỉ số dưới' },
  { id: 'vec', label: 'vec', insert: '$\\vec{F}$', title: 'Chèn ký hiệu vectơ', isVector: true },
  { id: 'delta', label: 'Δ', insert: '$\\Delta$', title: 'Delta' },
  { id: 'omega', label: 'ω', insert: '$\\omega$', title: 'Omega' },
  { id: 'pi', label: 'π', insert: '$\\pi$', title: 'Pi' },
  { id: 'deg', label: '°', insert: '°', title: 'Độ' },
  { id: 'arrow', label: '→', insert: '→', title: 'Mũi tên' },
];

function makeNewQuestion(type: QuizQuestionType = 'ABCD'): QuizQuestion {
  const id = `q_${crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36)}`;
  if (type === 'TEXT') {
    return {
      id,
      type: 'TEXT',
      time: '25',
      question: '',
      answers: [{ answer: '', case_sensitive: false }],
      image: null,
    };
  }
  if (type === 'VOTING') {
    return {
      id,
      type: 'VOTING',
      time: '20',
      question: '',
      answers: [{ answer: '' }, { answer: '' }, { answer: '' }],
      image: null,
    };
  }
  if (type === 'ORDER') {
    return {
      id,
      type: 'ORDER',
      time: '30',
      question: '',
      answers: [
        { answer: '', id: 0 },
        { answer: '', id: 1 },
        { answer: '', id: 2 },
      ],
      image: null,
    };
  }
  return {
    id,
    type,
    time: '20',
    question: '',
    answers: [
      { answer: '', right: true },
      { answer: '', right: false },
      { answer: '', right: false },
      { answer: '', right: false },
    ],
    image: null,
  };
}

function makeTrueFalseQuestion(): QuizQuestion {
  return {
    id: `q_${crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36)}`,
    type: 'ABCD',
    time: '15',
    question: '',
    answers: [
      { answer: 'Đúng', right: true },
      { answer: 'Sai', right: false },
    ],
    image: null,
  };
}

export function convertQuestionType(q: QuizQuestion, target: QuizQuestionType): QuizQuestion {
  if (q.type === target) return q;
  const fresh = makeNewQuestion(target);
  const base = {
    ...fresh,
    id: q.id,
    question: q.question,
    time: q.time,
    image: q.image ?? null,
    explanation: q.explanation,
  };

  const existing = q.answers.slice(0, LIMITS.MAX_OPTIONS_PER_QUESTION).map((a) => ({
    answer: a.answer,
    right: 'right' in a ? a.right === true : false,
  }));
  const nonEmptyTexts = existing.map((a) => a.answer).filter((s) => s.trim().length > 0);
  const fromChoice = q.type === 'ABCD' || q.type === 'CHECK';

  if (target === 'ABCD' || target === 'CHECK') {
    if (fromChoice || q.type === 'VOTING' || q.type === 'ORDER') {
      const kept: ABCDAnswer[] = existing.map((a) => ({
        answer: a.answer,
        right: fromChoice ? a.right : false,
      }));
      while (kept.length < LIMITS.MIN_OPTIONS_CHOICE) {
        kept.push({ answer: '', right: false });
      }
      return { ...base, answers: kept };
    }
    // TEXT -> ABCD/CHECK: keep non-empty accepted texts as right option(s) and pad to 4
    if (nonEmptyTexts.length > 0) {
      const kept: ABCDAnswer[] = nonEmptyTexts.map((answer, idx) => ({
        answer,
        right: target === 'ABCD' ? idx === 0 : true,
      }));
      while (kept.length < 4) kept.push({ answer: '', right: false });
      return { ...base, answers: kept };
    }
    return base;
  }

  if (target === 'VOTING') {
    if (q.type === 'TEXT') {
      if (nonEmptyTexts.length === 0) return base;
      const kept: VotingAnswer[] = nonEmptyTexts.map((answer) => ({ answer }));
      while (kept.length < LIMITS.MIN_OPTIONS_CHOICE) kept.push({ answer: '' });
      return { ...base, answers: kept };
    }
    const kept: VotingAnswer[] = existing.map((a) => ({ answer: a.answer }));
    while (kept.length < LIMITS.MIN_OPTIONS_CHOICE) kept.push({ answer: '' });
    return { ...base, answers: kept };
  }

  if (target === 'ORDER') {
    if (q.type === 'TEXT') {
      if (nonEmptyTexts.length === 0) return base;
      const kept: OrderAnswer[] = nonEmptyTexts.map((answer, id) => ({ answer, id }));
      while (kept.length < LIMITS.MIN_OPTIONS_CHOICE) kept.push({ answer: '', id: kept.length });
      return { ...base, answers: kept };
    }
    const kept: OrderAnswer[] = existing.map((a, id) => ({ answer: a.answer, id }));
    while (kept.length < LIMITS.MIN_OPTIONS_CHOICE) kept.push({ answer: '', id: kept.length });
    return { ...base, answers: kept };
  }

  // target === 'TEXT'
  const rightTexts = fromChoice
    ? existing.filter((a) => a.right && a.answer.trim().length > 0).map((a) => a.answer)
    : [];
  const chosen = rightTexts.length > 0 ? rightTexts : nonEmptyTexts;
  if (chosen.length > 0) {
    const kept: TextAnswer[] = chosen.slice(0, 12).map((answer) => ({
      answer,
      case_sensitive: false,
    }));
    return { ...base, answers: kept };
  }
  return base;
}

export function DeckEditorView({
  initialDeck,
  initialTab = 'visual',
  initialActiveIdx = 0,
  initialPasteText = '',
  initialDirty = false,
  suspendDraftSave = false,
  initialImportNotice = '',
  initialWarnings = [],
  onDirtyChange,
  onSave,
  onBack,
  onLaunchLive,
  onOpenOffline,
  onExportCqa,
}: DeckEditorViewProps) {
  const [deck, setDeck] = useState<QuizDeck>(() => structuredClone(initialDeck));
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [activeIdx, setActiveIdx] = useState<number>(() =>
    Math.max(0, Math.min(Math.max(0, initialDeck.questions.length - 1), initialActiveIdx)),
  );
  const [statusMsg, setStatusMsg] = useState<string>(initialImportNotice);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [importWarnings, setImportWarnings] = useState<string[]>(initialWarnings);
  const [pasteText, setPasteText] = useState<string>(initialPasteText);
  const [excelErrors, setExcelErrors] = useState<string[]>([]);
  const [imgBusy, setImgBusy] = useState(false);

  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const xlsxInputRef = useRef<HTMLInputElement | null>(null);
  const stemInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const savedSnapshotRef = useRef<string>(initialDirty ? '' : JSON.stringify(initialDeck));
  const deckRef = useRef<QuizDeck>(deck);
  deckRef.current = deck;

  const serializedDeck = useMemo(() => JSON.stringify(deck), [deck]);
  const isDirty = serializedDeck !== savedSnapshotRef.current || pasteText.trim().length > 0;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (suspendDraftSave) return;
    const id = window.setTimeout(() => {
      saveEditorDraft({ deck, tab, activeIdx, pasteText, isDirty });
    }, 300);
    return () => window.clearTimeout(id);
  }, [deck, tab, activeIdx, pasteText, isDirty, suspendDraftSave]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!suspendDraftSave) {
        saveEditorDraft({ deck: deckRef.current, tab, activeIdx, pasteText, isDirty: true });
      }
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty, suspendDraftSave, tab, activeIdx, pasteText]);

  const activeQ = deck.questions[activeIdx] ?? deck.questions[0] ?? null;
  const timeOptions = useMemo(() => {
    const cur = String(activeQ?.time ?? LIMITS.DEFAULT_TIME_SEC);
    if (BASE_TIME_OPTIONS.includes(cur)) return BASE_TIME_OPTIONS;
    return [...BASE_TIME_OPTIONS, cur].sort((a, b) => Number(a) - Number(b));
  }, [activeQ?.time]);
  const answerKeyIssues = useMemo(() => findDeckAnswerKeyIssues(deck.questions), [deck.questions]);
  const issueIndexSet = useMemo(() => new Set(answerKeyIssues.map((it) => it.index)), [answerKeyIssues]);

  const pastePreview = useMemo(() => {
    if (!pasteText.trim()) return { questions: [], errors: [] };
    return parseQuickPaste(pasteText);
  }, [pasteText]);

  const flashStatus = (msg: string) => {
    setErrorMsg('');
    setStatusMsg(msg);
  };

  const updateQuestion = (idx: number, patch: Partial<QuizQuestion>) => {
    setDeck((prev) => {
      const next = [...prev.questions];
      const cur = next[idx];
      if (!cur) return prev;
      next[idx] = { ...cur, ...patch };
      return { ...prev, questions: next };
    });
  };

  const handleSave = async (): Promise<QuizDeck | null> => {
    const trimmedTitle = deck.title.trim();
    if (!trimmedTitle) {
      setErrorMsg('Vui lòng nhập tiêu đề cho bộ đề.');
      return null;
    }
    const cleanDeck = { ...deck, title: trimmedTitle };
    setDeck(cleanDeck);
    try {
      await onSave(cleanDeck);
    } catch (e) {
      const isQuota =
        e instanceof DOMException &&
        (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED');
      const detail = isQuota
        ? 'Bộ nhớ trình duyệt đã đầy (thường gặp ở chế độ ẩn danh hoặc khi chèn nhiều ảnh).'
        : e instanceof Error
          ? e.message
          : 'Lỗi không xác định khi lưu vào máy.';
      setErrorMsg(
        `Không thể lưu bộ đề: ${detail} Hãy sang tab "Lưu .cqa / Xuất HTML" để tải bản .cqa dự phòng ngay.`,
      );
      return null;
    }
    savedSnapshotRef.current = JSON.stringify(cleanDeck);
    const stillDirty = pasteText.trim().length > 0;
    saveEditorDraft({ deck: cleanDeck, tab, activeIdx, pasteText, isDirty: stillDirty });
    onDirtyChange?.(stillDirty);
    flashStatus('Đã lưu bộ đề ngay trên trình duyệt máy thầy/cô.');
    return cleanDeck;
  };

  const handleInsertMath = (snippet: string) => {
    if (!activeQ) return;
    const el = stemInputRef.current;
    const cur = activeQ.question;
    if (el) {
      const start = el.selectionStart ?? cur.length;
      const end = el.selectionEnd ?? cur.length;
      const nextText = `${cur.slice(0, start)}${snippet}${cur.slice(end)}`;
      updateQuestion(activeIdx, { question: nextText });
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + snippet.length;
        el.setSelectionRange(pos, pos);
      });
    } else {
      updateQuestion(activeIdx, { question: `${cur} ${snippet}`.trim() });
    }
  };

  const handleImagePick = async (file: File) => {
    if (!activeQ) return;
    setImgBusy(true);
    setErrorMsg('');
    try {
      const res = await compressImageFileToWebp(file);
      updateQuestion(activeIdx, { image: res.dataUrl });
      const origKb = (res.originalBytes / 1024).toFixed(0);
      const compKb = (res.compressedBytes / 1024).toFixed(0);
      flashStatus(`Đã nén ảnh tự động: ${origKb} KB → ${compKb} KB (${res.width}×${res.height}px).`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Không thể xử lý ảnh.');
    } finally {
      setImgBusy(false);
    }
  };

  const appendImportedQuestions = (incoming: QuizQuestion[], sourceLabel: string): boolean => {
    const currentQuestions = deckRef.current.questions;
    const nonEmpty = currentQuestions.filter((q) => q.question.trim().length > 0);
    const available = Math.max(0, LIMITS.MAX_IMPORT_QUESTIONS - nonEmpty.length);
    const actuallyAdded = Math.min(incoming.length, available);
    const dropped = incoming.length - actuallyAdded;

    if (actuallyAdded === 0) {
      setErrorMsg(
        `Bộ đề đã đạt giới hạn tối đa ${LIMITS.MAX_IMPORT_QUESTIONS} câu. Không thể thêm ${incoming.length} câu từ ${sourceLabel}.`,
      );
      return false;
    }

    const merged = [...nonEmpty, ...incoming.slice(0, actuallyAdded)];
    deckRef.current = { ...deckRef.current, questions: merged };
    setDeck((prev) => ({ ...prev, questions: merged }));
    const parts = [`Đã thêm ${actuallyAdded} câu hỏi từ ${sourceLabel}!`];
    if (dropped > 0) {
      parts.push(`(Đã bỏ qua ${dropped} câu vì chạm trần ${LIMITS.MAX_IMPORT_QUESTIONS} câu/bộ đề.)`);
    }
    if (merged.length > LIMITS.MAX_LIVE_QUESTIONS) {
      parts.push(
        `Lưu ý: phòng Live chỉ hỗ trợ tối đa ${LIMITS.MAX_LIVE_QUESTIONS} câu/phòng (chiếu offline dùng được toàn bộ ${merged.length} câu).`,
      );
    }
    flashStatus(parts.join(' '));
    return true;
  };

  const handleAppendPaste = () => {
    if (pastePreview.questions.length === 0) return;
    if (!appendImportedQuestions(pastePreview.questions, 'văn bản dán nhanh')) return;
    setPasteText('');
    setTab('visual');
    setActiveIdx(0);
  };

  const handleExcelFile = async (file: File) => {
    setExcelErrors([]);
    setErrorMsg('');
    try {
      const res = await importExcelQuestions(file);
      setExcelErrors(res.errors);
      if (res.questions.length > 0) {
        const ok = appendImportedQuestions(res.questions, 'tệp Excel');
        if (ok && res.errors.length === 0) setTab('visual');
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Không thể đọc tệp Excel.');
    }
  };

  const moveQuestion = (from: number, dir: -1 | 1) => {
    const to = from + dir;
    if (to < 0 || to >= deck.questions.length) return;
    setDeck((prev) => {
      const copy = [...prev.questions];
      const item = copy[from]!;
      copy[from] = copy[to]!;
      copy[to] = item;
      return { ...prev, questions: copy };
    });
    setActiveIdx(to);
  };

  const removeQuestion = (idx: number) => {
    if (deck.questions.length <= 1) {
      setErrorMsg('Bộ đề cần giữ lại ít nhất 1 câu hỏi.');
      return;
    }
    setDeck((prev) => ({ ...prev, questions: prev.questions.filter((_, i) => i !== idx) }));
    setActiveIdx((prev) => Math.max(0, Math.min(prev, deck.questions.length - 2)));
  };

  const slugName =
    deck.title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase()
      .slice(0, 40) || 'bo-de-quiz';

  return (
    <div className="container stack-md">
      {/* Top toolbar */}
      <div className="card editor-topbar">
        <div className="editor-title-group">
          <button type="button" className="btn btn-ghost" onClick={onBack}>
            ← Trang chủ
          </button>
          <input
            type="text"
            className="input input-title"
            aria-label="Tiêu đề bộ đề"
            placeholder="Nhập tên bộ đề (ví dụ: Vật lí 10, Bài 5)..."
            maxLength={LIMITS.MAX_TITLE_LENGTH}
            value={deck.title}
            onChange={(e) => setDeck((p) => ({ ...p, title: e.target.value }))}
          />
        </div>
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={handleSave}>
            Lưu trên máy
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={async () => {
              const saved = await handleSave();
              if (saved) onOpenOffline(saved, 'projector');
            }}
          >
            Chiếu offline
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              const saved = await handleSave();
              if (saved) onLaunchLive(saved);
            }}
          >
            Mở phòng Live
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="alert alert-ok" role="status">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="alert alert-err" role="alert">
          {errorMsg}
        </div>
      )}
      {importWarnings.length > 0 && (
        <div className="alert alert-err stack-xs" role="alert">
          <div className="section-head">
            <strong>Lưu ý khi nhập tệp ({importWarnings.length} mục cần rà soát):</strong>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setImportWarnings([])}
            >
              Đã xem
            </button>
          </div>
          <ul>
            {importWarnings.slice(0, 12).map((w, i) => (
              <li key={i}>{w}</li>
            ))}
            {importWarnings.length > 12 && (
              <li>...và {importWarnings.length - 12} lưu ý khác.</li>
            )}
          </ul>
        </div>
      )}
      {answerKeyIssues.length > 0 && (
        <div className="alert alert-err stack-xs" role="alert">
          <strong>
            Có {answerKeyIssues.length} câu cần rà lại đáp án đúng trước khi mở phòng Live:
          </strong>
          <ul>
            {answerKeyIssues.slice(0, 8).map((issue) => (
              <li key={issue.index}>
                {issue.message}{' '}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setTab('visual');
                    setActiveIdx(issue.index);
                  }}
                >
                  Đi tới Câu {issue.index + 1}
                </button>
              </li>
            ))}
            {answerKeyIssues.length > 8 && (
              <li>...và {answerKeyIssues.length - 8} câu khác.</li>
            )}
          </ul>
        </div>
      )}

      {/* Editor Mode Tabs */}
      <div
        className="tab-bar"
        role="tablist"
        aria-label="Cách soạn và nạp câu hỏi"
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey) return;
          const curIdx = EDITOR_TABS.indexOf(tab);
          if (curIdx < 0) return;
          let nextIdx: number | null = null;
          if (e.key === 'ArrowRight') nextIdx = (curIdx + 1) % EDITOR_TABS.length;
          else if (e.key === 'ArrowLeft') nextIdx = (curIdx - 1 + EDITOR_TABS.length) % EDITOR_TABS.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = EDITOR_TABS.length - 1;
          if (nextIdx !== null) {
            e.preventDefault();
            setTab(EDITOR_TABS[nextIdx]!);
            tabRefs.current[nextIdx]?.focus();
          }
        }}
      >
        <button
          ref={(el) => { tabRefs.current[0] = el; }}
          id="tab-visual"
          type="button"
          role="tab"
          aria-selected={tab === 'visual'}
          aria-controls="panel-visual"
          tabIndex={tab === 'visual' ? 0 : -1}
          className={`tab-btn ${tab === 'visual' ? 'active' : ''}`}
          onClick={() => setTab('visual')}
        >
          Soạn trực quan ({deck.questions.length} câu)
        </button>
        <button
          ref={(el) => { tabRefs.current[1] = el; }}
          id="tab-paste"
          type="button"
          role="tab"
          aria-selected={tab === 'paste'}
          aria-controls="panel-paste"
          tabIndex={tab === 'paste' ? 0 : -1}
          className={`tab-btn ${tab === 'paste' ? 'active' : ''}`}
          onClick={() => setTab('paste')}
        >
          Dán văn bản nhanh
        </button>
        <button
          ref={(el) => { tabRefs.current[2] = el; }}
          id="tab-excel"
          type="button"
          role="tab"
          aria-selected={tab === 'excel'}
          aria-controls="panel-excel"
          tabIndex={tab === 'excel' ? 0 : -1}
          className={`tab-btn ${tab === 'excel' ? 'active' : ''}`}
          onClick={() => setTab('excel')}
        >
          Nhập Excel (.xlsx)
        </button>
        <button
          ref={(el) => { tabRefs.current[3] = el; }}
          id="tab-export"
          type="button"
          role="tab"
          aria-selected={tab === 'export'}
          aria-controls="panel-export"
          tabIndex={tab === 'export' ? 0 : -1}
          className={`tab-btn ${tab === 'export' ? 'active' : ''}`}
          onClick={() => setTab('export')}
        >
          Lưu .cqa / Xuất HTML
        </button>
      </div>

      {/* TAB 1: Visual Question Editor */}
      {tab === 'visual' && activeQ && (
        <div id="panel-visual" role="tabpanel" aria-labelledby="tab-visual" className="editor-layout">
          <aside className="card q-sidebar" aria-label="Danh sách câu hỏi">
            <div className="q-list">
              {deck.questions.map((q, idx) => (
                <button
                  key={q.id}
                  type="button"
                  className={`q-thumb ${idx === activeIdx ? 'active' : ''} ${issueIndexSet.has(idx) ? 'has-issue' : ''}`}
                  onClick={() => setActiveIdx(idx)}
                >
                  <span className="q-thumb-num">
                    Câu {idx + 1}
                    {issueIndexSet.has(idx) ? ' ⚠' : ''}
                  </span>
                  <span className="q-thumb-type">{QUESTION_TYPE_SHORT_LABELS[q.type]}</span>
                  <span className="q-thumb-text">{q.question.trim() || '(Chưa nhập nội dung)'}</span>
                </button>
              ))}
            </div>
            <div className="stack-xs q-add-btns">
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => {
                  const next = makeNewQuestion('ABCD');
                  setDeck((p) => ({ ...p, questions: [...p.questions, next] }));
                  setActiveIdx(deck.questions.length);
                }}
              >
                + Thêm câu trắc nghiệm
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-block"
                onClick={() => {
                  const next = makeTrueFalseQuestion();
                  setDeck((p) => ({ ...p, questions: [...p.questions, next] }));
                  setActiveIdx(deck.questions.length);
                }}
              >
                + Câu Đúng / Sai (2 nút)
              </button>
            </div>
          </aside>

          <section className="card q-canvas stack-md" aria-label={`Chỉnh sửa câu ${activeIdx + 1}`}>
            <div className="q-canvas-head">
              <div className="btn-row">
                <label className="inline-field">
                  <span>Dạng câu:</span>
                  <select
                    className="input input-compact"
                    value={activeQ.type}
                    onChange={(e) => {
                      const nextType = e.target.value as QuizQuestionType;
                      setDeck((prev) => {
                        const copy = [...prev.questions];
                        copy[activeIdx] = convertQuestionType(activeQ, nextType);
                        return { ...prev, questions: copy };
                      });
                    }}
                  >
                    {SUPPORTED_QUESTION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {QUESTION_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-field">
                  <span>Thời gian:</span>
                  <select
                    className="input input-compact"
                    value={activeQ.time}
                    onChange={(e) => updateQuestion(activeIdx, { time: e.target.value })}
                  >
                    {timeOptions.map((s) => (
                      <option key={s} value={s}>
                        {s} giây
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  aria-label="Di chuyển câu lên"
                  disabled={activeIdx === 0}
                  onClick={() => moveQuestion(activeIdx, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  aria-label="Di chuyển câu xuống"
                  disabled={activeIdx === deck.questions.length - 1}
                  onClick={() => moveQuestion(activeIdx, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn btn-danger-ghost btn-sm"
                  onClick={() => removeQuestion(activeIdx)}
                >
                  Xóa câu
                </button>
              </div>
            </div>

            {/* Question stem + KaTeX quick toolbar */}
            <div className="stack-xs">
              <label htmlFor="q-stem" className="field-label">
                Nội dung câu hỏi {activeIdx + 1} (gõ công thức trong <code>$...$</code>)
              </label>
              <div className="math-bar" role="toolbar" aria-label="Chèn nhanh ký hiệu Toán/Lí/Hóa">
                {MATH_SNIPPETS.map((sn) => (
                  <button
                    key={sn.id}
                    type="button"
                    className="math-btn"
                    title={sn.title}
                    aria-label={sn.title}
                    onClick={() => handleInsertMath(sn.insert)}
                  >
                    {sn.isVector ? (
                      <svg
                        className="math-vec-icon"
                        width="18"
                        height="18"
                        viewBox="0 0 18 18"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 4.5 H14.5 M11.8 2.2 L14.8 4.5 L11.8 6.8"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <text
                          x="9"
                          y="15.5"
                          textAnchor="middle"
                          fontFamily="'Lora', serif"
                          fontSize="13"
                          fontWeight="700"
                          fill="currentColor"
                        >
                          v
                        </text>
                      </svg>
                    ) : (
                      sn.label
                    )}
                  </button>
                ))}
              </div>
              <textarea
                id="q-stem"
                ref={stemInputRef}
                rows={3}
                className="input"
                maxLength={LIMITS.MAX_QUESTION_TEXT_LENGTH}
                placeholder="Nhập câu hỏi tại đây..."
                value={activeQ.question}
                onChange={(e) => updateQuestion(activeIdx, { question: e.target.value })}
              />
              {activeQ.question.includes('$') && (
                <div className="math-preview">
                  <span className="muted">Xem trước công thức: </span>
                  <MathText text={activeQ.question} />
                </div>
              )}
            </div>

            {/* Optional WebP Image */}
            <div className="img-upload-row">
              {activeQ.image ? (
                <div className="img-preview-box">
                  <img src={activeQ.image} alt={`Minh họa câu ${activeIdx + 1}`} className="img-preview" />
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-sm"
                    onClick={() => updateQuestion(activeIdx, { image: null })}
                  >
                    Gỡ ảnh
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={imgBusy}
                  onClick={() => imgInputRef.current?.click()}
                >
                  {imgBusy ? 'Đang nén WebP...' : '+ Thêm ảnh minh họa (tự nén WebP ≤ 250 KB)'}
                </button>
              )}
              <input
                ref={imgInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    void handleImagePick(f);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {/* Type-specific Answer Editors */}
            {(activeQ.type === 'ABCD' || activeQ.type === 'CHECK') && (
              <div className="stack-xs">
                <p className="field-label">
                  {activeQ.type === 'ABCD'
                    ? 'Các phương án (bấm chọn 1 đáp án đúng):'
                    : 'Các phương án (đánh dấu TẤT CẢ đáp án đúng):'}
                </p>
                <div className="ans-editor-grid">
                  {(activeQ.answers as ABCDAnswer[]).map((ans, aIdx) => {
                    const theme = getTileTheme(aIdx);
                    return (
                      <div key={aIdx} className={`ans-edit-card ${ans.right === true ? 'is-right' : ''}`}>
                        <span className="ans-tag" style={{ background: theme.bg, color: theme.fg }}>
                          {theme.symbol} {theme.letter}
                        </span>
                        <input
                          type="text"
                          className="input"
                          aria-label={`Đáp án ${theme.letter}`}
                          placeholder={`Nhập đáp án ${theme.letter}...`}
                          maxLength={LIMITS.MAX_ANSWER_TEXT_LENGTH}
                          value={ans.answer}
                          onChange={(e) => {
                            const copy = [...(activeQ.answers as ABCDAnswer[])];
                            copy[aIdx] = { ...ans, answer: e.target.value };
                            updateQuestion(activeIdx, { answers: copy });
                          }}
                        />
                        <label className="right-toggle">
                          <input
                            type={activeQ.type === 'ABCD' ? 'radio' : 'checkbox'}
                            name={`right_${activeQ.id}`}
                            checked={ans.right === true}
                            onClick={() => {
                              if (activeQ.type !== 'ABCD') return;
                              const list = activeQ.answers as ABCDAnswer[];
                              const multiRight = list.filter((it) => it.right === true).length > 1;
                              if (multiRight && ans.right === true) {
                                updateQuestion(activeIdx, {
                                  answers: list.map((it, i) => ({ ...it, right: i === aIdx })),
                                });
                              }
                            }}
                            onChange={(e) => {
                              const copy = (activeQ.answers as ABCDAnswer[]).map((it, i) =>
                                activeQ.type === 'ABCD'
                                  ? { ...it, right: i === aIdx }
                                  : i === aIdx
                                    ? { ...it, right: e.target.checked }
                                    : it,
                              );
                              updateQuestion(activeIdx, { answers: copy });
                            }}
                          />
                          <span>Đúng</span>
                        </label>
                        {(activeQ.answers as ABCDAnswer[]).length > 2 && (
                          <button
                            type="button"
                            className="btn-icon-del"
                            aria-label={`Xóa đáp án ${theme.letter}`}
                            onClick={() => {
                              const copy = (activeQ.answers as ABCDAnswer[]).filter((_, i) => i !== aIdx);
                              updateQuestion(activeIdx, { answers: copy });
                            }}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {(activeQ.answers as ABCDAnswer[]).length < LIMITS.MAX_OPTIONS_PER_QUESTION && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      updateQuestion(activeIdx, {
                        answers: [...(activeQ.answers as ABCDAnswer[]), { answer: '', right: false }],
                      })
                    }
                  >
                    + Thêm lựa chọn
                  </button>
                )}
              </div>
            )}

            {activeQ.type === 'VOTING' && (
              <div className="stack-xs">
                <p className="field-label">Các phương án bình chọn (không chấm điểm đúng/sai):</p>
                {(activeQ.answers as VotingAnswer[]).map((ans, aIdx) => {
                  const theme = getTileTheme(aIdx);
                  return (
                    <div key={aIdx} className="ans-edit-card">
                      <span className="ans-tag" style={{ background: theme.bg, color: theme.fg }}>
                        {theme.symbol} {theme.letter}
                      </span>
                      <input
                        type="text"
                        className="input"
                        aria-label={`Phương án bình chọn ${theme.letter}`}
                        placeholder={`Phương án ${theme.letter}...`}
                        value={ans.answer}
                        onChange={(e) => {
                          const copy = [...(activeQ.answers as VotingAnswer[])];
                          copy[aIdx] = { ...ans, answer: e.target.value };
                          updateQuestion(activeIdx, { answers: copy });
                        }}
                      />
                      {(activeQ.answers as VotingAnswer[]).length > 2 && (
                        <button
                          type="button"
                          className="btn-icon-del"
                          aria-label={`Xóa phương án ${theme.letter}`}
                          onClick={() =>
                            updateQuestion(activeIdx, {
                              answers: (activeQ.answers as VotingAnswer[]).filter((_, i) => i !== aIdx),
                            })
                          }
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
                {(activeQ.answers as VotingAnswer[]).length < LIMITS.MAX_OPTIONS_PER_QUESTION && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      updateQuestion(activeIdx, {
                        answers: [...(activeQ.answers as VotingAnswer[]), { answer: '' }],
                      })
                    }
                  >
                    + Thêm phương án
                  </button>
                )}
              </div>
            )}

            {activeQ.type === 'TEXT' && (
              <div className="stack-xs">
                <p className="field-label">
                  Các đáp án được chấp nhận (ví dụ thêm cả <code>9,8</code> và <code>9.8</code>):
                </p>
                {(activeQ.answers as TextAnswer[]).map((ans, aIdx) => (
                  <div key={aIdx} className="ans-edit-card">
                    <input
                      type="text"
                      className="input"
                      aria-label={`Đáp án chấp nhận ${aIdx + 1}`}
                      placeholder="Nhập đáp án đúng..."
                      value={ans.answer}
                      onChange={(e) => {
                        const copy = [...(activeQ.answers as TextAnswer[])];
                        copy[aIdx] = { ...ans, answer: e.target.value };
                        updateQuestion(activeIdx, { answers: copy });
                      }}
                    />
                    <label className="right-toggle">
                      <input
                        type="checkbox"
                        checked={ans.case_sensitive === true}
                        onChange={(e) => {
                          const copy = [...(activeQ.answers as TextAnswer[])];
                          copy[aIdx] = { ...ans, case_sensitive: e.target.checked };
                          updateQuestion(activeIdx, { answers: copy });
                        }}
                      />
                      <span>Phân biệt HOA/thường</span>
                    </label>
                    {(activeQ.answers as TextAnswer[]).length > 1 && (
                      <button
                        type="button"
                        className="btn-icon-del"
                        aria-label="Xóa đáp án"
                        onClick={() =>
                          updateQuestion(activeIdx, {
                            answers: (activeQ.answers as TextAnswer[]).filter((_, i) => i !== aIdx),
                          })
                        }
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    updateQuestion(activeIdx, {
                      answers: [...(activeQ.answers as TextAnswer[]), { answer: '', case_sensitive: false }],
                    })
                  }
                >
                  + Thêm cách viết chấp nhận
                </button>
              </div>
            )}

            {activeQ.type === 'ORDER' && (
              <div className="stack-xs">
                <p className="field-label">
                  Nhập các mục theo <strong>đúng thứ tự từ trên xuống dưới</strong> (hệ thống tự xáo trộn khi HS chơi):
                </p>
                {(activeQ.answers as OrderAnswer[]).map((ans, aIdx) => (
                  <div key={aIdx} className="ans-edit-card">
                    <span className="step-num">{aIdx + 1}</span>
                    <input
                      type="text"
                      className="input"
                      aria-label={`Mục sắp xếp thứ ${aIdx + 1}`}
                      placeholder={`Bước / Mục số ${aIdx + 1}...`}
                      value={ans.answer}
                      onChange={(e) => {
                        const copy = [...(activeQ.answers as OrderAnswer[])];
                        copy[aIdx] = { ...ans, answer: e.target.value, id: aIdx };
                        updateQuestion(activeIdx, { answers: copy });
                      }}
                    />
                    {(activeQ.answers as OrderAnswer[]).length > 2 && (
                      <button
                        type="button"
                        className="btn-icon-del"
                        aria-label={`Xóa mục ${aIdx + 1}`}
                        onClick={() =>
                          updateQuestion(activeIdx, {
                            answers: (activeQ.answers as OrderAnswer[])
                              .filter((_, i) => i !== aIdx)
                              .map((it, idx) => ({ ...it, id: idx })),
                          })
                        }
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
                {(activeQ.answers as OrderAnswer[]).length < LIMITS.MAX_OPTIONS_PER_QUESTION && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      updateQuestion(activeIdx, {
                        answers: [
                          ...(activeQ.answers as OrderAnswer[]),
                          { answer: '', id: (activeQ.answers as OrderAnswer[]).length },
                        ],
                      })
                    }
                  >
                    + Thêm mục sắp xếp
                  </button>
                )}
              </div>
            )}

            {/* Explanation */}
            <div className="stack-xs">
              <label htmlFor="q-explain" className="field-label">
                Giải thích ngắn (hiện sau khi chốt đáp án, không bắt buộc)
              </label>
              <input
                id="q-explain"
                type="text"
                className="input"
                maxLength={LIMITS.MAX_EXPLANATION_LENGTH}
                placeholder="Ví dụ: Áp dụng công thức v = s / t..."
                value={activeQ.explanation ?? ''}
                onChange={(e) => updateQuestion(activeIdx, { explanation: e.target.value || undefined })}
              />
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Quick Paste from Word / AI */}
      {tab === 'paste' && (
        <section id="panel-paste" role="tabpanel" aria-labelledby="tab-paste" className="card stack-md">
          <div className="section-head">
            <div>
              <h2>Dán văn bản trắc nghiệm nhanh</h2>
              <p className="muted">
                Copy từ Word/ChatGPT dán vào đây. Đánh dấu đáp án đúng bằng dấu <code>*</code> trước chữ cái
                (ví dụ <code>*B. ...</code>) hoặc thêm dòng <code>Đáp án: B</code>.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPasteText(QUICK_PASTE_PLACEHOLDER)}
            >
              Điền ví dụ 5 dạng
            </button>
          </div>
          <textarea
            rows={13}
            className="input mono-input"
            aria-label="Khung dán văn bản câu hỏi"
            placeholder={QUICK_PASTE_PLACEHOLDER}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <div className="paste-summary">
            <span className="meta-tag meta-tag-ok">Hợp lệ: {pastePreview.questions.length} câu</span>
            {pastePreview.errors.length > 0 && (
              <span className="meta-tag meta-tag-bronze">Cần sửa: {pastePreview.errors.length} khối</span>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={pastePreview.questions.length === 0}
              onClick={handleAppendPaste}
            >
              Thêm {pastePreview.questions.length} câu vào bộ đề →
            </button>
          </div>
          {pastePreview.errors.length > 0 && (
            <div className="alert alert-err stack-xs" role="alert">
              <strong>Các câu chưa nhận diện được:</strong>
              <ul>
                {pastePreview.errors.map((err) => (
                  <li key={`${err.blockIndex}-${err.line}`}>
                    Dòng {err.line} (<em>{err.preview}</em>): {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Excel (.xlsx) Import */}
      {tab === 'excel' && (
        <section id="panel-excel" role="tabpanel" aria-labelledby="tab-excel" className="card stack-md">
          <h2>Nhập câu hỏi từ Excel (.xlsx)</h2>
          <p className="muted">
            Xử lý 100% trên trình duyệt máy thầy/cô. Bấm tải file mẫu bên dưới, điền câu hỏi rồi chọn nạp lại.
          </p>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-secondary btn-lg"
              onClick={() => void downloadExcelTemplate()}
            >
              1. Tải file Excel mẫu (.xlsx)
            </button>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              onClick={() => xlsxInputRef.current?.click()}
            >
              2. Chọn file Excel để nhập
            </button>
            <input
              ref={xlsxInputRef}
              type="file"
              accept=".xlsx"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void handleExcelFile(f);
                  e.target.value = '';
                }
              }}
            />
          </div>
          {excelErrors.length > 0 && (
            <div className="alert alert-err" role="alert">
              <strong>Một số dòng bị bỏ qua:</strong>
              <ul>
                {excelErrors.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: Export (.cqa / standalone HTML / JSON) */}
      {tab === 'export' && (
        <section id="panel-export" role="tabpanel" aria-labelledby="tab-export" className="card stack-md">
          <h2>Lưu trữ &amp; chia sẻ tệp đề (không cần cloud)</h2>
          <div className="export-grid">
            <div className="export-card">
              <h3>Tệp .cqa (chuẩn ClassQuiz)</h3>
              <p className="muted">
                Gói gọn cả câu hỏi lẫn ảnh vào 1 tệp duy nhất để lưu USB/Google Drive hoặc mở chéo trên{' '}
                <code>classquiz.de</code>.
              </p>
              <button type="button" className="btn btn-primary" onClick={() => onExportCqa(deck)}>
                Tải tệp {slugName}.cqa
              </button>
            </div>
            <div className="export-card">
              <h3>Tệp .html tự luyện ngoại tuyến</h3>
              <p className="muted">
                Xuất 1 tệp web đơn tự chạy (không cần mạng, không gửi dữ liệu) để thầy/cô gửi thẳng vào nhóm Zalo cho HS tự ôn.
              </p>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  const html = buildStandalonePracticeHtml(deck);
                  triggerFileDownload(
                    new Blob([html], { type: 'text/html;charset=utf-8' }),
                    `tu-luyen-${slugName}.html`,
                  );
                  flashStatus('Đã xuất tệp .html tự luyện ngoại tuyến!');
                }}
              >
                Xuất .html gửi Zalo
              </button>
            </div>
            <div className="export-card">
              <h3>Bản sao JSON</h3>
              <p className="muted">Lưu định dạng văn bản JSON để sao lưu hoặc chia sẻ với đồng nghiệp.</p>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  triggerFileDownload(
                    new Blob([JSON.stringify(deck, null, 2)], { type: 'application/json;charset=utf-8' }),
                    `${slugName}.json`,
                  );
                }}
              >
                Tải .json
              </button>
            </div>
          </div>
          <div className="stack-xs">
            <label htmlFor="deck-desc" className="field-label">
              Mô tả bộ đề (không bắt buộc)
            </label>
            <input
              id="deck-desc"
              type="text"
              className="input"
              maxLength={LIMITS.MAX_DESC_LENGTH}
              value={deck.description}
              onChange={(e) => setDeck((p) => ({ ...p, description: e.target.value }))}
              placeholder="Ví dụ: Củng cố 10 phút cuối tiết Vật lí 10..."
            />
          </div>
        </section>
      )}
    </div>
  );
}
