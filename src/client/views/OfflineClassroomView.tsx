// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// 100% browser-side offline mode: Classroom Team Projector + Individual Self-Practice.

import { useEffect, useState } from 'react';
import { getTileTheme } from '../../shared/palette';
import { normalizeTextAnswer } from '../../shared/scoring';
import type {
  ABCDAnswer,
  OrderAnswer,
  QuizDeck,
  TextAnswer,
  VotingAnswer,
} from '../../shared/types';
import { MathText } from '../components/MathText';
import { isSoundMuted, setSoundMuted, soundFx } from '../lib/audio';
import { buildStandalonePracticeHtml, triggerFileDownload } from '../lib/offline-html';

interface OfflineClassroomViewProps {
  deck: QuizDeck;
  initialMode: 'projector' | 'practice';
  onExit: () => void;
}

interface Team {
  name: string;
  score: number;
}

function shuffleOrder(items: OrderAnswer[]): Array<{ answer: string; orig: number }> {
  const arr = items.map((a, i) => ({ answer: a.answer, orig: i }));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function OfflineClassroomView({ deck, initialMode, onExit }: OfflineClassroomViewProps) {
  const [mode, setMode] = useState<'projector' | 'practice'>(initialMode);
  const [qIdx, setQIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [running, setRunning] = useState(false);
  const [muted, setMuted] = useState(isSoundMuted());

  const currentQ = deck.questions[qIdx];
  const timeLimit = Math.max(5, Number(currentQ?.time) || 20);
  const [secondsLeft, setSecondsLeft] = useState(timeLimit);

  // Team scoreboard (Projector mode)
  const [teams, setTeams] = useState<Team[]>([
    { name: 'Tổ 1', score: 0 },
    { name: 'Tổ 2', score: 0 },
    { name: 'Tổ 3', score: 0 },
    { name: 'Tổ 4', score: 0 },
  ]);

  // Individual Self-Practice state
  const [practiceCorrect, setPracticeCorrect] = useState(0);
  const [practiceTotal, setPracticeTotal] = useState(0);
  const [practiceChoice, setPracticeChoice] = useState<number | null>(null);
  const [practiceChecks, setPracticeChecks] = useState<number[]>([]);
  const [practiceText, setPracticeText] = useState('');
  const [practiceOrder, setPracticeOrder] = useState<Array<{ answer: string; orig: number }>>(() =>
    currentQ?.type === 'ORDER' ? shuffleOrder(currentQ.answers as OrderAnswer[]) : [],
  );
  const [practiceFeedback, setPracticeFeedback] = useState<{ ok: boolean | null; msg: string } | null>(null);
  const [finished, setFinished] = useState(false);

  const loadQuestion = (nextIdx: number) => {
    const q = deck.questions[nextIdx];
    setQIdx(nextIdx);
    setRevealed(false);
    setRunning(false);
    setSecondsLeft(Math.max(5, Number(q?.time) || 20));
    setPracticeChoice(null);
    setPracticeChecks([]);
    setPracticeText('');
    setPracticeFeedback(null);
    setPracticeOrder(q?.type === 'ORDER' ? shuffleOrder(q.answers as OrderAnswer[]) : []);
  };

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

  const handlePracticeAbcd = (optIdx: number) => {
    if (!currentQ || revealed) return;
    setPracticeChoice(optIdx);
    setRevealed(true);
    if (currentQ.type === 'VOTING') {
      soundFx.submit();
      setPracticeFeedback({ ok: null, msg: 'Đã ghi nhận lựa chọn (câu bình chọn không tính điểm).' });
      return;
    }
    const right = Boolean((currentQ.answers as ABCDAnswer[])[optIdx]?.right);
    setPracticeTotal((n) => n + 1);
    if (right) {
      setPracticeCorrect((n) => n + 1);
      soundFx.correct();
      setPracticeFeedback({ ok: true, msg: 'Chính xác!' });
    } else {
      soundFx.wrong();
      setPracticeFeedback({ ok: false, msg: 'Chưa đúng. Đáp án đúng đã được đánh dấu bên dưới.' });
    }
  };

  const handlePracticeCheckSubmit = () => {
    if (!currentQ || revealed) return;
    const opts = currentQ.answers as ABCDAnswer[];
    const set = new Set(practiceChecks);
    const ok = opts.every((o, i) => Boolean(o.right) === set.has(i));
    setRevealed(true);
    setPracticeTotal((n) => n + 1);
    if (ok) {
      setPracticeCorrect((n) => n + 1);
      soundFx.correct();
      setPracticeFeedback({ ok: true, msg: 'Chính xác trọn bộ!' });
    } else {
      soundFx.wrong();
      setPracticeFeedback({ ok: false, msg: 'Chưa khớp toàn bộ đáp án đúng.' });
    }
  };

  const handlePracticeTextSubmit = () => {
    if (!currentQ || revealed) return;
    const accepted = currentQ.answers as TextAnswer[];
    const ok = accepted.some(
      (a) =>
        normalizeTextAnswer(practiceText, a.case_sensitive) ===
        normalizeTextAnswer(a.answer, a.case_sensitive),
    );
    setRevealed(true);
    setPracticeTotal((n) => n + 1);
    if (ok) {
      setPracticeCorrect((n) => n + 1);
      soundFx.correct();
      setPracticeFeedback({ ok: true, msg: 'Chính xác!' });
    } else {
      soundFx.wrong();
      setPracticeFeedback({
        ok: false,
        msg: `Chưa đúng. Đáp án chấp nhận: ${accepted.map((a) => a.answer).join(' | ')}`,
      });
    }
  };

  const handlePracticeOrderSubmit = () => {
    if (!currentQ || revealed) return;
    const ok = practiceOrder.every((item, pos) => item.orig === pos);
    setRevealed(true);
    setPracticeTotal((n) => n + 1);
    if (ok) {
      setPracticeCorrect((n) => n + 1);
      soundFx.correct();
      setPracticeFeedback({ ok: true, msg: 'Thứ tự hoàn toàn chính xác!' });
    } else {
      soundFx.wrong();
      setPracticeFeedback({ ok: false, msg: 'Chưa đúng thứ tự. Xem đáp án chuẩn bên dưới.' });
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
      <header className="arena-topbar">
        <div className="btn-row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onExit}>
            ← Thoát
          </button>
          <span className="badge badge-ink">Ngoại tuyến · 0 server</span>
          <strong className="arena-title-short">{deck.title}</strong>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className={`btn btn-sm ${mode === 'projector' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setMode('projector');
              setFinished(false);
              loadQuestion(qIdx);
            }}
          >
            Chiếu lớp chia đội
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'practice' ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => {
              setMode('practice');
              setFinished(false);
              setPracticeCorrect(0);
              setPracticeTotal(0);
              loadQuestion(0);
            }}
          >
            Tự luyện
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={exportSingleHtml}>
            Xuất .html Zalo
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={toggleMute}>
            {muted ? '🔇 Tắt tiếng' : '🔊 Có tiếng'}
          </button>
        </div>
      </header>

      <main className="arena-main">
        {finished || !currentQ ? (
          <div className="card arena-card stack-md center-text">
            <h1>Hoàn thành bộ đề!</h1>
            {mode === 'practice' ? (
              <p className="big-score">
                Kết quả tự luyện: {practiceCorrect} / {practiceTotal} câu đúng
              </p>
            ) : (
              <div className="team-podium">
                {[...teams]
                  .sort((a, b) => b.score - a.score)
                  .map((t, i) => (
                    <div key={t.name} className="team-final-card">
                      <span className="rank-pill">#{i + 1}</span>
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
                  setPracticeCorrect(0);
                  setPracticeTotal(0);
                  loadQuestion(0);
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
            <div className="arena-status-bar">
              <span className="pill-meta">
                Câu {qIdx + 1} / {deck.questions.length} · {currentQ.type}
              </span>
              {mode === 'projector' && (
                <div className="btn-row">
                  <span className={`timer-badge ${secondsLeft <= 5 ? 'urgent' : ''}`}>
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
                <span className="pill-meta">
                  Đúng: {practiceCorrect}/{practiceTotal}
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
            {(currentQ.type === 'ABCD' || currentQ.type === 'VOTING') && (
              <div className="tile-grid">
                {(currentQ.answers as Array<ABCDAnswer | VotingAnswer>).map((ans, idx) => {
                  const th = getTileTheme(idx);
                  const isRight = currentQ.type === 'ABCD' && 'right' in ans && ans.right;
                  const cls = [
                    'answer-tile',
                    revealed && isRight ? 'tile-correct' : '',
                    revealed && currentQ.type === 'ABCD' && !isRight ? 'tile-dim' : '',
                    practiceChoice === idx ? 'tile-selected' : '',
                  ].join(' ');
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={cls}
                      style={{ backgroundColor: th.bg, color: th.fg }}
                      onClick={() => {
                        if (mode === 'practice') handlePracticeAbcd(idx);
                      }}
                    >
                      <span className="tile-sym" aria-hidden="true">
                        {th.symbol}
                      </span>
                      <span className="tile-label">
                        <MathText text={ans.answer} />
                      </span>
                      {revealed && isRight && <span className="tile-check">✓ Đúng</span>}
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
                    const cls = [
                      'answer-tile',
                      checked ? 'tile-selected' : '',
                      revealed && ans.right ? 'tile-correct' : '',
                      revealed && !ans.right ? 'tile-dim' : '',
                    ].join(' ');
                    return (
                      <button
                        key={idx}
                        type="button"
                        className={cls}
                        style={{ backgroundColor: th.bg, color: th.fg }}
                        onClick={() => {
                          if (mode !== 'practice' || revealed) return;
                          setPracticeChecks((prev) =>
                            prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx],
                          );
                        }}
                      >
                        <span className="tile-sym" aria-hidden="true">
                          {mode === 'practice' ? (checked ? '☑' : '☐') : th.symbol}
                        </span>
                        <span className="tile-label">
                          <MathText text={ans.answer} />
                        </span>
                        {revealed && ans.right && <span className="tile-check">✓ Đúng</span>}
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
                    <input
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
                      'Câu trả lời ngắn — HS viết ra bảng con/giơ tay, sau đó thầy/cô bấm "Hiện đáp án".'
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
                              className="btn btn-ghost btn-sm"
                              aria-label="Đưa lên"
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
                              className="btn btn-ghost btn-sm"
                              aria-label="Đưa xuống"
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
                ← Câu trước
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
                    Hiện đáp án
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
                  {qIdx + 1 < deck.questions.length ? 'Câu tiếp theo →' : 'Tổng kết'}
                </button>
              </div>
            </div>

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
