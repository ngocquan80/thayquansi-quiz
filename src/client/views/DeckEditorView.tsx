// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { useMemo, useRef, useState } from 'react';
import { getTileTheme } from '../../shared/palette';
import { QUICK_PASTE_PLACEHOLDER, parseQuickPaste } from '../../shared/quick-paste';
import {
  LIMITS,
  QUESTION_TYPE_LABELS,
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

type EditorTab = 'visual' | 'paste' | 'excel' | 'export';

interface DeckEditorViewProps {
  initialDeck: QuizDeck;
  initialTab?: EditorTab;
  initialImportNotice?: string;
  initialWarnings?: string[];
  onSave: (deck: QuizDeck) => Promise<void>;
  onBack: () => void;
  onLaunchLive: (deck: QuizDeck) => void;
  onOpenOffline: (deck: QuizDeck, mode: 'projector' | 'practice') => void;
  onExportCqa: (deck: QuizDeck) => void;
}

const MATH_SNIPPETS: Array<{ label: string; insert: string; title: string }> = [
  { label: '$x$', insert: '$x$', title: 'Chèn công thức inline' },
  { label: 'a/b', insert: '$\\dfrac{a}{b}$', title: 'Phân số' },
  { label: '√x', insert: '$\\sqrt{x}$', title: 'Căn bậc hai' },
  { label: 'x²', insert: '$x^2$', title: 'Lũy thừa / chỉ số trên' },
  { label: 'x₁', insert: '$x_1$', title: 'Chỉ số dưới' },
  { label: 'v⃗', insert: '$\\vec{F}$', title: 'Vectơ' },
  { label: 'Δ', insert: '$\\Delta$', title: 'Delta' },
  { label: 'ω', insert: '$\\omega$', title: 'Omega' },
  { label: 'π', insert: '$\\pi$', title: 'Pi' },
  { label: '°', insert: '°', title: 'Độ' },
  { label: '→', insert: '→', title: 'Mũi tên' },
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

function convertQuestionType(q: QuizQuestion, target: QuizQuestionType): QuizQuestion {
  if (q.type === target) return q;
  const fresh = makeNewQuestion(target);
  return {
    ...fresh,
    id: q.id,
    question: q.question,
    time: q.time,
    image: q.image ?? null,
    explanation: q.explanation,
  };
}

export function DeckEditorView({
  initialDeck,
  initialTab = 'visual',
  initialImportNotice = '',
  initialWarnings = [],
  onSave,
  onBack,
  onLaunchLive,
  onOpenOffline,
  onExportCqa,
}: DeckEditorViewProps) {
  const [deck, setDeck] = useState<QuizDeck>(() => structuredClone(initialDeck));
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [statusMsg, setStatusMsg] = useState<string>(initialImportNotice);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [importWarnings, setImportWarnings] = useState<string[]>(initialWarnings);
  const [pasteText, setPasteText] = useState<string>('');
  const [excelErrors, setExcelErrors] = useState<string[]>([]);
  const [imgBusy, setImgBusy] = useState(false);

  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const xlsxInputRef = useRef<HTMLInputElement | null>(null);
  const stemInputRef = useRef<HTMLTextAreaElement | null>(null);

  const activeQ = deck.questions[activeIdx] ?? deck.questions[0] ?? null;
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

  const handleSave = async (): Promise<boolean> => {
    const trimmedTitle = deck.title.trim();
    if (!trimmedTitle) {
      setErrorMsg('Vui lòng nhập tiêu đề cho bộ đề.');
      return false;
    }
    const cleanDeck = { ...deck, title: trimmedTitle };
    setDeck(cleanDeck);
    await onSave(cleanDeck);
    flashStatus('Đã lưu bộ đề ngay trên trình duyệt máy thầy/cô.');
    return true;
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

  const handleAppendPaste = () => {
    if (pastePreview.questions.length === 0) return;
    setDeck((prev) => {
      const nonEmpty = prev.questions.filter((q) => q.question.trim().length > 0);
      const merged = [...nonEmpty, ...pastePreview.questions].slice(0, LIMITS.MAX_IMPORT_QUESTIONS);
      return { ...prev, questions: merged };
    });
    const added = pastePreview.questions.length;
    setPasteText('');
    setTab('visual');
    setActiveIdx(0);
    flashStatus(`Đã thêm ${added} câu hỏi từ văn bản dán nhanh!`);
  };

  const handleExcelFile = async (file: File) => {
    setExcelErrors([]);
    setErrorMsg('');
    try {
      const res = await importExcelQuestions(file);
      setExcelErrors(res.errors);
      if (res.questions.length > 0) {
        setDeck((prev) => {
          const nonEmpty = prev.questions.filter((q) => q.question.trim().length > 0);
          return {
            ...prev,
            questions: [...nonEmpty, ...res.questions].slice(0, LIMITS.MAX_IMPORT_QUESTIONS),
          };
        });
        flashStatus(`Đã nhập ${res.questions.length} câu hỏi từ tệp Excel!`);
        if (res.errors.length === 0) setTab('visual');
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
            placeholder="Nhập tên bộ đề (ví dụ: Vật lí 10 — Bài 5)..."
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
              if (await handleSave()) onOpenOffline(deck, 'projector');
            }}
          >
            Chiếu offline
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              if (await handleSave()) onLaunchLive(deck);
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
      <div className="tab-bar" role="tablist" aria-label="Cách soạn và nạp câu hỏi">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'visual'}
          className={`tab-btn ${tab === 'visual' ? 'active' : ''}`}
          onClick={() => setTab('visual')}
        >
          Soạn trực quan ({deck.questions.length} câu)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'paste'}
          className={`tab-btn ${tab === 'paste' ? 'active' : ''}`}
          onClick={() => setTab('paste')}
        >
          Dán văn bản nhanh
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'excel'}
          className={`tab-btn ${tab === 'excel' ? 'active' : ''}`}
          onClick={() => setTab('excel')}
        >
          Nhập Excel (.xlsx)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'export'}
          className={`tab-btn ${tab === 'export' ? 'active' : ''}`}
          onClick={() => setTab('export')}
        >
          Lưu .cqa / Xuất HTML
        </button>
      </div>

      {/* TAB 1: Visual Question Editor */}
      {tab === 'visual' && activeQ && (
        <div className="editor-layout">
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
                  <span className="q-thumb-type">{q.type}</span>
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
                    {['10', '15', '20', '25', '30', '45', '60', '90', '120'].map((s) => (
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
                  className="btn btn-ghost btn-sm"
                  aria-label="Di chuyển câu lên"
                  disabled={activeIdx === 0}
                  onClick={() => moveQuestion(activeIdx, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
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
                    key={sn.label}
                    type="button"
                    className="math-chip"
                    title={sn.title}
                    onClick={() => handleInsertMath(sn.insert)}
                  >
                    {sn.label}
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
                      <div key={aIdx} className={`ans-edit-card ${ans.right ? 'is-right' : ''}`}>
                        <span className="ans-badge" style={{ background: theme.bg, color: theme.fg }}>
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
                            checked={ans.right}
                            onClick={() => {
                              if (activeQ.type !== 'ABCD') return;
                              const list = activeQ.answers as ABCDAnswer[];
                              const multiRight = list.filter((it) => it.right === true).length > 1;
                              if (multiRight && ans.right) {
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
                      <span className="ans-badge" style={{ background: theme.bg, color: theme.fg }}>
                        {theme.symbol} {theme.letter}
                      </span>
                      <input
                        type="text"
                        className="input"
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
                        checked={ans.case_sensitive}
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
        <section className="card stack-md">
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
            <span className="badge badge-ok">Hợp lệ: {pastePreview.questions.length} câu</span>
            {pastePreview.errors.length > 0 && (
              <span className="badge badge-err">Cần sửa: {pastePreview.errors.length} khối</span>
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
        <section className="card stack-md">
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
        <section className="card stack-md">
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
