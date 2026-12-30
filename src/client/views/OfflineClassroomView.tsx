// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// 100% browser-side offline mode: Classroom Team Projector + Individual Self-Practice.

import { useEffect, useMemo, useRef, useState } from 'react';
import { getTileTheme } from '../../shared/palette';
import { normalizeTextAnswer } from '../../shared/scoring';
import {
  QUESTION_TYPE_LABELS,
  QUESTION_TYPE_SHORT_LABELS,
  type ABCDAnswer,
  type OrderAnswer,
  type QuizDeck,
  type TextAnswer,
  type VotingAnswer,
} from '../../shared/types';
import { MathText } from '../components/MathText';
import { isSoundMuted, setSoundMuted, soundFx } from '../lib/audio';
import { buildStandalonePracticeHtml, triggerFileDownload } from '../lib/offline-html';

export interface OfflineTeam {
  name: string;
  score: number;
}

export interface OfflinePracticeRecord {
  ok: boolean | null;
  msg: string;
  choice?: number | null;
  checks?: number[];
  text?: string;
  order?: Array<{ answer: string; orig: number }>;
}

export interface OfflineSessionSnapshot {
  mode: 'projector' | 'practice';
  qIdx: number;
  teams: OfflineTeam[];
  practiceResults: Record<number, OfflinePracticeRecord>;
  finished: boolean;
}

interface OfflineClassroomViewProps {
  deck: QuizDeck;
  initialMode: 'projector' | 'practice';
  initialSession?: OfflineSessionSnapshot | null;
  onSessionChange?: (deckId: string, snapshot: OfflineSessionSnapshot) => void;
  onExit: () => void;
}

const DEFAULT_TEAMS: OfflineTeam[] = [
  { name: 'Tổ 1', score: 0 },
  { name: 'Tổ 2', score: 0 },
  { name: 'Tổ 3', score: 0 },
  { name: 'Tổ 4', score: 0 },
];

function shuffleOrder(items: OrderAnswer[]): Array<{ answer: string; orig: number }> {
  const arr = items.map((a, i) => ({ answer: a.answer, orig: i }));
  if (arr.length < 2) return arr;
  const allSame = arr.every((x) => x.answer === arr[0]!.answer);
  for (let tries = 0; tries < 10; tries++) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
    if (allSame || arr.some((x, i) => x.orig !== i)) return arr;
  }
  if (!allSame) {
    const tmp = arr[0]!;
    arr[0] = arr[1]!;
    arr[1] = tmp;
  }
  return arr;
}

export function OfflineClassroomView({
  deck,
  initialMode,
  initialSession = null,
  onSessionChange,
  onExit,
}: OfflineClassroomViewProps) {
  const clampedStartIdx = Math.max(
    0,
    Math.min(
      Math.max(0, deck.questions.length - 1),
      Number.isInteger(initialSession?.qIdx) ? initialSession!.qIdx : 0,
    ),
  );
  const startMode = initialSession?.mode ?? initialMode;
  const startResults = initialSession?.practiceResults ?? {};
  const startRec = startMode === 'practice' ? startResults[clampedStartIdx] : undefined;

  const [mode, setMode] = useState<'projector' | 'practice'>(startMode);
  const [qIdx, setQIdx] = useState(clampedStartIdx);
  const [revealed, setRevealed] = useState(Boolean(startRec));
  const [running, setRunning] = useState(false);
  const [muted, setMuted] = useState(isSoundMuted());

  const currentQ = deck.questions[qIdx];
  const timeLimit = Math.max(5, Number(currentQ?.time) || 20);
  const [secondsLeft, setSecondsLeft] = useState(timeLimit);

  // Team scoreboard (Projector mode)
  const [teams, setTeams] = useState<OfflineTeam[]>(() =>
    initialSession?.teams && initialSession.teams.length >= 2
      ? initialSession.teams.slice(0, 6).map((t) => ({ name: t.name, score: Math.max(0, Number(t.score) || 0) }))
      : DEFAULT_TEAMS.map((t) => ({ ...t })),
  );

  // Individual Self-Practice state keyed per question index (prevents double-counting on Back)
  const [practiceResults, setPracticeResults] = useState<Record<number, OfflinePracticeRecord>>(startResults);
  const [practiceChoice, setPracticeChoice] = useState<number | null>(startRec?.choice ?? null);
  const [practiceChecks, setPracticeChecks] = useState<number[]>(startRec?.checks ?? []);
  const [practiceText, setPracticeText] = useState(startRec?.text ?? '');
  const [practiceOrder, setPracticeOrder] = useState<Array<{ answer: string; orig: number }>>(() => {
    if (startRec?.order && startRec.order.length > 0) return startRec.order;
    return currentQ?.type === 'ORDER' ? shuffleOrder(currentQ.answers as OrderAnswer[]) : [];
  });
  const [practiceFeedback, setPracticeFeedback] = useState<{ ok: boolean | null; msg: string } | null>(
    startRec ? { ok: startRec.ok, msg: startRec.msg } : null,
  );
  const [practiceWarn, setPracticeWarn] = useState('');
  const [finished, setFinished] = useState(Boolean(initialSession?.finished));

  const { gradedTotal, votingCount, answeredGraded, practiceCorrect, skippedGraded } = useMemo(() => {
    let graded = 0;
    let voting = 0;
    let answered = 0;
    let correct = 0;
    deck.questions.forEach((q, i) => {
      if (q.type === 'VOTING') {
        voting++;
        return;
      }
      graded++;
      const rec = practiceResults[i];
      if (rec && rec.ok !== null) {
        answered++;
        if (rec.ok === true) correct++;
      }
    });
    return {
      gradedTotal: graded,
      votingCount: voting,
      answeredGraded: answered,
      practiceCorrect: correct,
      skippedGraded: Math.max(0, graded - answered),
    };
  }, [deck.questions, practiceResults]);

  useEffect(() => {
    onSessionChange?.(deck.id, { mode, qIdx, teams, practiceResults, finished });
  }, [deck.id, mode, qIdx, teams, practiceResults, finished, onSessionChange]);

  const loadQuestion = (
    nextIdx: number,
    nextMode: 'projector' | 'practice' = mode,
    resultsMap: Record<number, OfflinePracticeRecord> = practiceResults,
  ) => {
    const q = deck.questions[nextIdx];
    const rec = nextMode === 'practice' ? resultsMap[nextIdx] : undefined;
    setQIdx(nextIdx);
    setRunning(false);
    setSecondsLeft(Math.max(5, Number(q?.time) || 20));
    setPracticeWarn('');
    if (rec) {
      setRevealed(true);
      setPracticeChoice(rec.choice ?? null);
      setPracticeChecks(rec.checks ?? []);
      setPracticeText(rec.text ?? '');
      setPracticeFeedback({ ok: rec.ok, msg: rec.msg });
      setPracticeOrder(
        rec.order && rec.order.length > 0
          ? rec.order
          : q?.type === 'ORDER'
            ? shuffleOrder(q.answers as OrderAnswer[])
            : [],
      );
    } else {
      setRevealed(false);
      setPracticeChoice(null);
      setPracticeChecks([]);
      setPracticeText('');
      setPracticeFeedback(null);
      setPracticeOrder(q?.type === 'ORDER' ? shuffleOrder(q.answers as OrderAnswer[]) : []);
    }
  };

  const shortcutStateRef = useRef({
    mode,
    finished,
    revealed,
    qIdx,
    total: deck.questions.length,
    loadQuestion,
  });
  shortcutStateRef.current = {
    mode,
    finished,
    revealed,
    qIdx,
    total: deck.questions.length,
    loadQuestion,
  };

  // Classroom presenter / keyboard shortcuts in projector mode (Space, ArrowRight/PageDown, ArrowLeft/PageUp)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = shortcutStateRef.current;
      if (
        s.mode !== 'projector' ||
        s.finished ||
        s.total === 0 ||
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === ' ' && target?.closest('button, a[href], summary, [role="button"]')) return;

      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        if (!s.revealed) {
          setRunning(false);
          setRevealed(true);
          soundFx.reveal();
        } else if (s.qIdx + 1 < s.total) {
          s.loadQuestion(s.qIdx + 1, 'projector');
        } else {
          setFinished(true);
          soundFx.podium();
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        if (s.qIdx > 0) {
          e.preventDefault();
          s.loadQuestion(s.qIdx - 1, 'projector');
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        if (!s.revealed) {
          setRunning((r) => !r);
        } else if (s.qIdx + 1 < s.total) {
          s.loadQuestion(s.qIdx + 1, 'projector');
        } else {
          setFinished(true);
          soundFx.podium();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!running || revealed || mode !== 'projector') return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setRunning(false);
          soundFx.reveal();
          return 0;
        }
        if (prev <= 6) soundFx.tick();
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, revealed, mode]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  const adjustTeam = (idx: number, delta: number) => {
    setTeams((prev) => prev.map((t, i) => (i === idx ? { ...t, score: Math.max(0, t.score + delta) } : t)));
  };

  const recordPractice = (rec: OfflinePracticeRecord) => {
    setPracticeResults((prev) => (prev[qIdx] ? prev : { ...prev, [qIdx]: rec }));
    setPracticeFeedback({ ok: rec.ok, msg: rec.msg });
    setRevealed(true);
    setPracticeWarn('');
  };

  const handlePracticeAbcd = (optIdx: number) => {
    if (!currentQ || revealed || practiceResults[qIdx]) return;
    setPracticeChoice(optIdx);
    if (currentQ.type === 'VOTING') {
      soundFx.submit();
      recordPractice({
        ok: null,
        choice: optIdx,
        msg: 'Đã ghi nhận lựa chọn (câu bình chọn không tính điểm).',
      });
      return;
    }
    const right = (currentQ.answers as ABCDAnswer[])[optIdx]?.right === true;
    if (right) {
      soundFx.correct();
      recordPractice({ ok: true, choice: optIdx, msg: 'Chính xác!' });
    } else {
      soundFx.wrong();
      recordPractice({
        ok: false,
        choice: optIdx,
        msg: 'Chưa đúng. Đáp án đúng đã được đánh dấu bên dưới.',
      });
    }
  };

  const handlePracticeCheckSubmit = () => {
    if (!currentQ || revealed || practiceResults[qIdx]) return;
    const opts = currentQ.answers as ABCDAnswer[];
    const set = new Set(practiceChecks);
    const ok = opts.every((o, i) => (o.right === true) === set.has(i));
    if (ok) {
      soundFx.correct();
      recordPractice({ ok: true, checks: [...practiceChecks], msg: 'Chính xác trọn bộ!' });
    } else {
      soundFx.wrong();
      recordPractice({ ok: false, checks: [...practiceChecks], msg: 'Chưa khớp toàn bộ đáp án đúng.' });
    }
  };

  const handlePracticeTextSubmit = () => {
    if (!currentQ || revealed || practiceResults[qIdx]) return;
    if (!practiceText.trim()) {
      setPracticeWarn('Vui lòng nhập câu trả lời trước khi kiểm tra.');
      return;
    }
    const accepted = currentQ.answers as TextAnswer[];
    const ok = accepted.some(
      (a) =>
        normalizeTextAnswer(practiceText, a.case_sensitive === true) ===
        normalizeTextAnswer(a.answer, a.case_sensitive === true),
    );
    if (ok) {
      soundFx.correct();
      recordPractice({ ok: true, text: practiceText, msg: 'Chính xác!' });
    } else {
      soundFx.wrong();
      recordPractice({
        ok: false,
        text: practiceText,
        msg: `Chưa đúng. Đáp án chấp nhận: ${accepted.map((a) => a.answer).join(' | ')}`,
      });
    }
  };

  const handlePracticeOrderSubmit = () => {
    if (!currentQ || revealed || practiceResults[qIdx]) return;
    const ok = practiceOrder.every((item, pos) => item.orig === pos);
    if (ok) {
      soundFx.correct();
      recordPractice({
        ok: true,
        order: practiceOrder.map((x) => ({ ...x })),
        msg: 'Thứ tự hoàn toàn chính xác!',
      });
    } else {
      soundFx.wrong();
      recordPractice({
        ok: false,
        order: practiceOrder.map((x) => ({ ...x })),
        msg: 'Chưa đúng thứ tự. Xem đáp án chuẩn bên dưới.',
      });
    }
  };

  const exportSingleHtml = () => {
    const html = buildStandalonePracticeHtml(deck);
    triggerFileDownload(
      new Blob([html], { type: 'text/html;charset=utf-8' }),
      'tu-luyen-ngoai-tuyen.html',
    );
  };

  return (
    <div className="arena-shell">
      <a href="#main-content" className="skip-link">
        Bỏ qua tới nội dung chính
      </a>
      <header className="arena-topbar">
        <div className="btn-row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onExit}>
            ← Thoát
          </button>
          <span className="meta-tag meta-tag-ink arena-offline-tag">Ngoại tuyến · Không cần máy chủ</span>
          <strong className="arena-title-short">{deck.title}</strong>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className={`btn btn-sm ${mode === 'projector' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setMode('projector');
              setFinished(false);
              loadQuestion(qIdx, 'projector');
            }}
          >
            Chiếu lớp<span className="nav-word-extra"> chia đội</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'practice' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setMode('practice');
              setFinished(false);
              loadQuestion(qIdx, 'practice');
            }}
          >
            Tự luyện
          </button>
          <button type="button" className="btn btn-ghost btn-sm arena-export-btn" onClick={exportSingleHtml}>
            Xuất .html Zalo
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm arena-mute-btn"
            aria-label={muted ? 'Bật tiếng' : 'Tắt tiếng'}
            onClick={toggleMute}
          >
            <span aria-hidden="true">{muted ? '🔇' : '🔊'}</span>
            <span className="nav-word-extra">{muted ? ' Tắt tiếng' : ' Có tiếng'}</span>
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="arena-main">
        {finished || !currentQ ? (
          <div className="card arena-card stack-md center-text">
            <h1>Hoàn thành bộ đề!</h1>
            {mode === 'practice' ? (
              <div className="stack-xs">
                <p className="big-score">
                  Kết quả tự luyện: {practiceCorrect} / {gradedTotal} câu đúng
                </p>
                <p className="muted">
                  Đã làm: {answeredGraded} · Bỏ qua: {skippedGraded}
                  {votingCount > 0 ? ` · Không tính ${votingCount} câu bình chọn` : ''}
                </p>
              </div>
            ) : (
              <div className="team-podium">
                {[...teams]
                  .sort((a, b) => b.score - a.score)
                  .map((t, i) => (
                    <div key={t.name} className="team-final-card">
                      <span className="rank-num">#{i + 1}</span>
                      <strong>{t.name}</strong>
                      <span className="team-pts">{t.score} điểm</span>
                    </div>
                  ))}
              </div>
            )}
            <div className="btn-row center-row">
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => {
                  setFinished(false);
                  if (mode === 'practice') {
                    setPracticeResults({});
                    loadQuestion(0, 'practice', {});
                  } else {
                    loadQuestion(0, 'projector');
                  }
                }}
              >
                Chơi lại từ câu 1
              </button>
              <button type="button" className="btn btn-secondary btn-lg" onClick={onExit}>
                Về trang chủ
              </button>
            </div>
          </div>
        ) : (
          <div className="arena-stage stack-md">
            <div className={`arena-status-bar ${mode === 'projector' ? 'is-projector' : ''}`}>
              <span className="stage-meta">
                Câu {qIdx + 1}/{deck.questions.length}
                <span className="stage-type-wrap">
                  {' '}·{' '}
                  <span className="stage-type-long">{QUESTION_TYPE_LABELS[currentQ.type]}</span>
                  <span className="stage-type-short">{QUESTION_TYPE_SHORT_LABELS[currentQ.type]}</span>
                </span>
              </span>
              {mode === 'projector' && (
                <div className="btn-row">
                  <span className={`timer-box ${secondsLeft <= 5 ? 'urgent' : ''}`}>
                    {secondsLeft}s
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setRunning((r) => !r)}
                  >
                    {running ? 'Tạm dừng' : 'Bấm giờ ▶'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setRunning(false);
                      setSecondsLeft(timeLimit);
                    }}
                  >
                    Đặt lại
                  </button>
                </div>
              )}
              {mode === 'practice' && (
                <span className="stage-meta">
                  Đúng: {practiceCorrect}/{answeredGraded}
                  <span className="nav-word-extra"> (tổng {gradedTotal})</span>
                </span>
              )}
            </div>

            <div className="card stage-question-card">
              <h1 className="stage-question-text">
                <MathText text={currentQ.question} />
              </h1>
              {currentQ.image && (
                <img
                  src={currentQ.image}
                  alt={`Minh họa câu ${qIdx + 1}`}
                  className="stage-question-img"
                />
              )}
            </div>

            {/* Answers Display */}
            <div className="arena-answers-slot">
            {(currentQ.type === 'ABCD' || currentQ.type === 'VOTING') && (
              <div className="tile-grid">
                {(currentQ.answers as Array<ABCDAnswer | VotingAnswer>).map((ans, idx) => {
                  const th = getTileTheme(idx);
                  const isRight = currentQ.type === 'ABCD' && 'right' in ans && ans.right === true;
                  const cls = [
                    'answer-tile',
                    revealed && isRight ? 'tile-correct' : '',
                    revealed && currentQ.type === 'ABCD' && !isRight ? 'tile-dim' : '',
                    practiceChoice === idx ? 'tile-selected' : '',
                  ].join(' ');
                  const content = (
                    <>
                      <span className="tile-sym" aria-hidden="true">
                        {th.symbol}
                      </span>
                      <span className="tile-label">
                        <MathText text={ans.answer} />
                      </span>
                      {revealed && isRight && <span className="tile-check">✓ Đúng</span>}
                    </>
                  );
                  if (mode === 'projector') {
                    return (
                      <div
                        key={idx}
                        className={`${cls} answer-tile-static`}
                        style={{ backgroundColor: th.bg, color: th.fg }}
                      >
                        {content}
                      </div>
                    );
                  }
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={cls}
                      style={{ backgroundColor: th.bg, color: th.fg }}
                      onClick={() => handlePracticeAbcd(idx)}
                    >
                      {content}
                    </button>
                  );
                })}
              </div>
            )}

            {currentQ.type === 'CHECK' && (
              <div className="stack-sm">
                <div className="tile-grid">
                  {(currentQ.answers as ABCDAnswer[]).map((ans, idx) => {
                    const th = getTileTheme(idx);
                    const checked = practiceChecks.includes(idx);
                    const isRight = ans.right === true;
                    const cls = [
                      'answer-tile',
                      checked ? 'tile-selected' : '',
                      revealed && isRight ? 'tile-correct' : '',
                      revealed && !isRight ? 'tile-dim' : '',
                    ].join(' ');
                    const content = (
                      <>
                        <span className="tile-sym" aria-hidden="true">
                          {mode === 'practice' ? (checked ? '☑' : '☐') : th.symbol}
                        </span>
                        <span className="tile-label">
                          <MathText text={ans.answer} />
                        </span>
                        {revealed && isRight && <span className="tile-check">✓ Đúng</span>}
                      </>
                    );
                    if (mode === 'projector') {
                      return (
                        <div
                          key={idx}
                          className={`${cls} answer-tile-static`}
                          style={{ backgroundColor: th.bg, color: th.fg }}
                        >
                          {content}
                        </div>
                      );
                    }
                    return (
                      <button
                        key={idx}
                        type="button"
                        className={cls}
                        aria-pressed={checked}
                        style={{ backgroundColor: th.bg, color: th.fg }}
                        onClick={() => {
                          if (revealed) return;
                          setPracticeChecks((prev) =>
                            prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx],
                          );
                        }}
                      >
                        {content}
                      </button>
                    );
                  })}
                </div>
                {mode === 'practice' && !revealed && (
                  <button type="button" className="btn btn-primary btn-lg" onClick={handlePracticeCheckSubmit}>
                    Kiểm tra đáp án đã chọn
                  </button>
                )}
              </div>
            )}

            {currentQ.type === 'TEXT' && (
              <div className="card stack-sm">
                {mode === 'practice' ? (
                  <>
                    <label htmlFor="offline-text-answer" className="sr-only">
                      Câu trả lời của bạn
                    </label>
                    <input
                      id="offline-text-answer"
                      type="text"
                      className="input input-lg"
                      placeholder="Nhập câu trả lời của bạn..."
                      disabled={revealed}
                      value={practiceText}
                      onChange={(e) => setPracticeText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handlePracticeTextSubmit();
                      }}
                    />
                    {practiceWarn && (
                      <div className="alert alert-err" role="alert">
                        {practiceWarn}
                      </div>
                    )}
                    {!revealed && (
                      <button type="button" className="btn btn-primary btn-lg" onClick={handlePracticeTextSubmit}>
                        Kiểm tra đáp án
                      </button>
                    )}
                  </>
                ) : (
                  <p className="muted center-text">
                    {revealed ? (
                      <strong className="reveal-text-ans">
                        Đáp án: {(currentQ.answers as TextAnswer[]).map((a) => a.answer).join('  |  ')}
                      </strong>
                    ) : (
                      'Câu trả lời ngắn: HS viết ra bảng con/giơ tay, sau đó thầy/cô bấm "Hiện đáp án".'
                    )}
                  </p>
                )}
              </div>
            )}

            {currentQ.type === 'ORDER' && (
              <div className="card stack-sm">
                {!revealed ? (
                  <>
                    {practiceOrder.map((item, pos) => (
                      <div key={item.orig} className="order-row">
                        <span className="order-text">
                          <strong>{pos + 1}.</strong> <MathText text={item.answer} />
                        </span>
                        {mode === 'practice' && (
                          <div className="btn-row">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm btn-icon"
                              aria-label={`Đưa mục ${pos + 1} lên`}
                              disabled={pos === 0}
                              onClick={() => {
                                const c = [...practiceOrder];
                                const t = c[pos - 1]!;
                                c[pos - 1] = c[pos]!;
                                c[pos] = t;
                                setPracticeOrder(c);
                              }}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm btn-icon"
                              aria-label={`Đưa mục ${pos + 1} xuống`}
                              disabled={pos === practiceOrder.length - 1}
                              onClick={() => {
                                const c = [...practiceOrder];
                                const t = c[pos + 1]!;
                                c[pos + 1] = c[pos]!;
                                c[pos] = t;
                                setPracticeOrder(c);
                              }}
                            >
                              ↓
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    {mode === 'practice' && (
                      <button type="button" className="btn btn-primary btn-lg" onClick={handlePracticeOrderSubmit}>
                        Kiểm tra thứ tự
                      </button>
                    )}
                  </>
                ) : (
                  <ol className="order-reveal-list">
                    {(currentQ.answers as OrderAnswer[]).map((a, i) => (
                      <li key={i}>
                        <MathText text={a.answer} />
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}

            {practiceFeedback && (
              <div
                className={`alert ${practiceFeedback.ok === true ? 'alert-ok' : practiceFeedback.ok === false ? 'alert-err' : 'alert-info'}`}
                role="status"
              >
                {practiceFeedback.msg}
              </div>
            )}
            </div>

            {revealed && currentQ.explanation && (
              <div className="card explain-box">
                <strong>Giải thích: </strong>
                <MathText text={currentQ.explanation} />
              </div>
            )}

            {/* Navigation controls */}
            <div className="btn-row between-row">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={qIdx === 0}
                onClick={() => loadQuestion(qIdx - 1)}
              >
                ← <span className="nav-word-extra">Câu </span>trước
              </button>
              <div className="btn-row">
                {mode === 'projector' && !revealed && (
                  <button
                    type="button"
                    className="btn btn-accent btn-lg"
                    onClick={() => {
                      setRunning(false);
                      setRevealed(true);
                      soundFx.reveal();
                    }}
                  >
                    <span className="nav-word-extra">Hiện </span>Đáp án
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={() => {
                    if (qIdx + 1 < deck.questions.length) {
                      loadQuestion(qIdx + 1);
                    } else {
                      setFinished(true);
                      soundFx.podium();
                    }
                  }}
                >
                  {qIdx + 1 < deck.questions.length ? (
                    <>
                      <span className="nav-word-extra">Câu </span>tiếp<span className="nav-word-extra"> theo</span> →
                    </>
                  ) : (
                    'Tổng kết'
                  )}
                </button>
              </div>
            </div>

            {mode === 'projector' && (
              <p className="hint-small center-text arena-kbd-hint">
                Phím tắt trình chiếu: <code>Space</code> (bấm giờ / câu tiếp) · <code>→</code> (hiện đáp án / câu tiếp) · <code>←</code> (câu trước)
              </p>
            )}

            {/* Classroom Team Scoreboard Bar */}
            {mode === 'projector' && (
              <section className="card team-bar" aria-label="Bảng điểm chia tổ">
                <div className="team-bar-head">
                  <strong>Bảng điểm nhanh trên lớp</strong>
                  <div className="btn-row">
                    {teams.length < 6 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() =>
                          setTeams((p) => [...p, { name: `Tổ ${p.length + 1}`, score: 0 }])
                        }
                      >
                        + Tổ
                      </button>
                    )}
                    {teams.length > 2 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setTeams((p) => p.slice(0, -1))}
                      >
                        − Bớt
                      </button>
                    )}
                  </div>
                </div>
                <div className="team-grid">
                  {teams.map((t, idx) => (
                    <div key={idx} className="team-card">
                      <span className="team-name">{t.name}</span>
                      <span className="team-score">{t.score}</span>
                      <div className="team-btns">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => adjustTeam(idx, -5)}>
                          -5
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => adjustTeam(idx, 5)}>
                          +5
                        </button>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => adjustTeam(idx, 10)}>
                          +10
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
