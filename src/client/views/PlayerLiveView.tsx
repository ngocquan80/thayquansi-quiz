// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Student Mobile-First Live View (390x844 zero horizontal overflow, 0 Turnstile, auto-reconnect).

import { useEffect, useRef, useState } from 'react';
import { getTileTheme } from '../../shared/palette';
import {
  LIMITS,
  type AnswerSubmission,
  type PlayerCommand,
  type PublicOrderItem,
  type RoomSnapshotForPlayer,
  type ServerMessage,
} from '../../shared/types';
import { MathText } from '../components/MathText';
import { buildRoomWsUrl, getRoomStatus, joinLiveRoom, type ApiError } from '../lib/api';
import { soundFx } from '../lib/audio';
import {
  clearPlayerSession,
  loadPlayerSession,
  savePlayerSession,
  type PlayerSession,
} from '../lib/storage';

interface PlayerLiveViewProps {
  initialPin: string;
  teacherLocked?: boolean;
  onExit: () => void;
}

export function PlayerLiveView({ initialPin, teacherLocked = false, onExit }: PlayerLiveViewProps) {
  const [pin, setPin] = useState(initialPin.replace(/\D/g, '').slice(0, 6));
  const [roomInfo, setRoomInfo] = useState<{
    checked: boolean;
    exists: boolean;
    title?: string;
    locked?: boolean;
    askStudentCode?: boolean;
    rateLimited?: boolean;
    networkError?: boolean;
    message?: string;
  }>({ checked: false, exists: false });

  const [nameInput, setNameInput] = useState('');
  const [joinErr, setJoinErr] = useState('');
  const [joining, setJoining] = useState(false);

  const [session, setSession] = useState<PlayerSession | null>(() =>
    initialPin.length === 6 ? loadPlayerSession(initialPin) : null,
  );
  const [state, setState] = useState<RoomSnapshotForPlayer | null>(null);
  const [connStatus, setConnStatus] = useState<'idle' | 'connecting' | 'open' | 'reconnecting' | 'ended'>('idle');
  const [endedMsg, setEndedMsg] = useState('');
  const [toast, setToast] = useState('');
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Per-question draft & server-confirmed submission state
  const [confirmedIdx, setConfirmedIdx] = useState(-1);
  const [pendingSubmitIdx, setPendingSubmitIdx] = useState(-1);
  const [selectedChecks, setSelectedChecks] = useState<number[]>([]);
  const [textDraft, setTextDraft] = useState('');
  const [orderDraft, setOrderDraft] = useState<PublicOrderItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const lastQIdxRef = useRef(-1);
  const endedRef = useRef(false);
  const pendingSubmitRef = useRef(-1);
  const pendingTimerRef = useRef<number | null>(null);

  const clearPendingSubmit = () => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    pendingSubmitRef.current = -1;
    setPendingSubmitIdx(-1);
  };

  // Look up room status when 6-digit PIN is ready and not yet joined
  useEffect(() => {
    if (session) return;
    const clean = pin.replace(/\D/g, '');
    if (clean.length !== 6) {
      setRoomInfo({ checked: false, exists: false });
      return;
    }
    const existing = loadPlayerSession(clean);
    if (existing) {
      setSession(existing);
      return;
    }
    let active = true;
    getRoomStatus(clean)
      .then((res) => {
        if (!active) return;
        setRoomInfo({
          checked: true,
          exists: res.exists,
          title: res.title,
          locked: res.locked,
          askStudentCode: res.askStudentCode,
          rateLimited: res.rateLimited,
          networkError: res.networkError,
          message: res.message,
        });
      })
      .catch(() => {
        if (active) setRoomInfo({ checked: true, exists: false, networkError: true });
      });
    return () => {
      active = false;
    };
  }, [pin, session]);

  // WebSocket lifecycle once joined
  useEffect(() => {
    if (!session) return;
    let alive = true;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;
    let lastRevealSoundQ = -1;
    endedRef.current = false;

    const connect = () => {
      if (!alive || endedRef.current) return;
      setConnStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const ws = new WebSocket(buildRoomWsUrl(session.pin));
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        ws.send(
          JSON.stringify({
            type: 'auth',
            role: 'player',
            playerId: session.playerId,
            token: session.playerToken,
          }),
        );
        setConnStatus('open');
        setToast('');
        if (pingTimer) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send('ping');
        }, 25_000);
      };

      ws.onmessage = (ev) => {
        if (ev.data === 'pong') return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        if (msg.type === 'player_state') {
          setClockOffsetMs(msg.serverNow - Date.now());
          setState(msg.state);
          if (msg.state.questionIndex !== lastQIdxRef.current) {
            lastQIdxRef.current = msg.state.questionIndex;
            setSelectedChecks([]);
            setTextDraft('');
            setOrderDraft(msg.state.currentQuestion?.orderItems ?? []);
            clearPendingSubmit();
            setConfirmedIdx(msg.state.hasAnswered ? msg.state.questionIndex : -1);
          } else if (msg.state.hasAnswered) {
            clearPendingSubmit();
            setConfirmedIdx(msg.state.questionIndex);
          } else if (msg.state.phase !== 'QUESTION') {
            clearPendingSubmit();
          }
          if (
            msg.state.phase === 'REVEAL' &&
            msg.state.myLastResult &&
            msg.state.hasAnswered &&
            lastRevealSoundQ !== msg.state.questionIndex
          ) {
            lastRevealSoundQ = msg.state.questionIndex;
            if (msg.state.myLastResult.isCorrect === true) soundFx.correct();
            else if (msg.state.myLastResult.isCorrect === false) soundFx.wrong();
          }
        } else if (msg.type === 'answer_ack') {
          clearPendingSubmit();
          setConfirmedIdx(msg.questionIndex);
          setToast('');
          soundFx.submit();
        } else if (msg.type === 'kicked' || msg.type === 'room_closed') {
          clearPendingSubmit();
          endedRef.current = true;
          clearPlayerSession(session.pin);
          setEndedMsg(msg.reason);
          setConnStatus('ended');
        } else if (msg.type === 'error') {
          clearPendingSubmit();
          if (msg.code === 'already_answered' && lastQIdxRef.current >= 0) {
            setConfirmedIdx(lastQIdxRef.current);
          }
          setToast(msg.message);
        }
      };

      ws.onclose = (ev) => {
        if (pingTimer) window.clearInterval(pingTimer);
        clearPendingSubmit();
        if (!alive || endedRef.current) return;
        if (ev.code === 4401 || ev.code === 4403) {
          clearPlayerSession(session.pin);
          lastQIdxRef.current = -1;
          setState(null);
          setConfirmedIdx(-1);
          setSelectedChecks([]);
          setTextDraft('');
          setOrderDraft([]);
          setSession(null);
          setJoinErr('Phiên tham gia đã hết hạn hoặc phòng đã đóng.');
          return;
        }
        if (ev.code === 4000) {
          endedRef.current = true;
          setEndedMsg('Bạn vừa mở phòng này ở một tab khác.');
          setConnStatus('ended');
          return;
        }
        attempt++;
        const delay = Math.min(8000, 1000 * attempt) + Math.floor(Math.random() * 800);
        const shouldProbe = attempt === 1 || attempt % 5 === 0;
        setConnStatus('reconnecting');
        retryTimer = window.setTimeout(async () => {
          if (!alive || endedRef.current) return;
          if (shouldProbe) {
            try {
              const status = await getRoomStatus(session.pin);
              if (!alive || endedRef.current) return;
              if (!status.exists && !status.rateLimited && !status.networkError) {
                endedRef.current = true;
                clearPlayerSession(session.pin);
                lastQIdxRef.current = -1;
                setState(null);
                setConfirmedIdx(-1);
                setSelectedChecks([]);
                setTextDraft('');
                setOrderDraft([]);
                setEndedMsg('Phòng đã đóng hoặc đã tự xóa khỏi máy chủ.');
                setConnStatus('ended');
                return;
              }
            } catch {
              // Transient network error; proceed to reconnect backoff
            }
          }
          connect();
        }, delay);
      };
    };

    connect();
    return () => {
      alive = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      clearPendingSubmit();
      try {
        wsRef.current?.close(1000, 'Player left');
      } catch {
        // ignore
      }
    };
  }, [session]);

  useEffect(() => {
    if (!state || state.phase !== 'QUESTION') return;
    const tick = () => {
      if (state.pausedRemainingMs !== null) {
        setSecondsLeft(Math.ceil(state.pausedRemainingMs / 1000));
        return;
      }
      if (state.questionEndsAt === null) return;
      const rem = Math.max(0, state.questionEndsAt - (Date.now() + clockOffsetMs));
      setSecondsLeft(Math.ceil(rem / 1000));
    };
    tick();
    const id = window.setInterval(tick, 300);
    return () => window.clearInterval(id);
  }, [state?.phase, state?.questionEndsAt, state?.pausedRemainingMs, clockOffsetMs]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPin = pin.replace(/\D/g, '');
    if (cleanPin.length !== 6) {
      setJoinErr('Mã PIN gồm đúng 6 chữ số.');
      return;
    }
    const trimmedName = nameInput.trim();
    if (!trimmedName) {
      setJoinErr('Vui lòng nhập tên gọi hoặc biệt danh.');
      return;
    }
    setJoining(true);
    setJoinErr('');
    try {
      const res = await joinLiveRoom(cleanPin, trimmedName);
      const nextSession: PlayerSession = {
        pin: cleanPin,
        playerId: res.playerId,
        playerToken: res.playerToken,
        playerName: res.playerName,
        title: res.title,
      };
      savePlayerSession(nextSession);
      setSession(nextSession);
    } catch (err) {
      const apiErr = err as Partial<ApiError>;
      setJoinErr(apiErr.message ?? 'Không thể vào phòng. Kiểm tra lại mã PIN.');
    } finally {
      setJoining(false);
    }
  };

  const submitAnswer = (submission: AnswerSubmission) => {
    if (!state || state.phase !== 'QUESTION') return;
    if (state.pausedRemainingMs !== null) {
      setToast('Giáo viên đang tạm dừng đồng hồ, vui lòng chờ tiếp tục để chọn đáp án.');
      return;
    }
    if (
      state.hasAnswered ||
      confirmedIdx === state.questionIndex ||
      pendingSubmitIdx === state.questionIndex
    ) {
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setToast('Mạng đang nối lại, vui lòng bấm gửi lại sau 1 giây.');
      return;
    }
    const cmd: PlayerCommand = {
      type: 'submit_answer',
      questionIndex: state.questionIndex,
      submission,
    };
    const qIdx = state.questionIndex;
    ws.send(JSON.stringify(cmd));
    setToast('');
    pendingSubmitRef.current = qIdx;
    setPendingSubmitIdx(qIdx);
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
    }
    pendingTimerRef.current = window.setTimeout(() => {
      pendingTimerRef.current = null;
      if (pendingSubmitRef.current === qIdx) {
        pendingSubmitRef.current = -1;
        setPendingSubmitIdx(-1);
        setToast('Chưa nhận được xác nhận từ máy chủ, vui lòng bấm gửi lại.');
      }
    }, 6000);
  };

  const handleResetToPinEntry = () => {
    endedRef.current = false;
    setEndedMsg('');
    setSession(null);
    setState(null);
    setPin('');
    setJoinErr('');
    setRoomInfo({ checked: false, exists: false });
    if (window.location.pathname !== '/vao' || window.location.search) {
      window.history.replaceState(null, '', '/vao');
    }
  };

  if (endedMsg) {
    return (
      <div className="player-shell">
        <main id="main-content" tabIndex={-1} className="player-main">
          <div className="card player-card stack-md center-text">
            <h1>Phiên chơi đã kết thúc</h1>
            <p className="lead">{endedMsg}</p>
            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              onClick={teacherLocked ? handleResetToPinEntry : onExit}
            >
              {teacherLocked ? 'Vào phòng khác' : 'Về trang chủ'}
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="player-shell">
        <main id="main-content" tabIndex={-1} className="player-main">
          <form className="card player-card player-join-form stack-md" onSubmit={handleJoin} noValidate>
          <div className="player-join-head">
            <button type="button" className="btn btn-ghost btn-sm self-start" onClick={onExit}>
              {teacherLocked ? '← Đăng nhập Giáo viên' : '← Trang chủ'}
            </button>
            <h1>Vào phòng chơi</h1>
          </div>
          <div className="player-join-fields">
            <div className="stack-xs">
              <label htmlFor="p-pin" className="field-label">
                Mã PIN (6 chữ số)
              </label>
              <input
                id="p-pin"
                type="text"
                inputMode="numeric"
                className="input input-pin"
                maxLength={6}
                placeholder="123456"
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setJoinErr('');
                }}
              />
            </div>

            <div className="stack-xs">
              <label htmlFor="p-name" className="field-label">
                {roomInfo.askStudentCode ? 'Số thứ tự + Tên gọi (theo gợi ý GV)' : 'Tên gọi hoặc biệt danh'}
              </label>
              <input
                id="p-name"
                type="text"
                className="input input-lg"
                maxLength={LIMITS.MAX_NAME_LENGTH}
                placeholder={roomInfo.askStudentCode ? 'Ví dụ: 12 - Minh Anh' : 'Ví dụ: Minh Anh, Mèo Cam...'}
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  setJoinErr('');
                }}
              />
              <p className="hint-small player-join-hint">
                Không cần email hay tài khoản. Tên chỉ hiển thị tạm trong ca chơi và tự xóa khi đóng phòng.
              </p>
            </div>
          </div>

          {roomInfo.checked && roomInfo.exists && (
            <div className="alert alert-ok">
              Phòng: <strong>{roomInfo.title}</strong>
              {roomInfo.locked ? ' (đang khóa)' : ''}
            </div>
          )}
          {roomInfo.checked && roomInfo.rateLimited && pin.length === 6 && (
            <div className="alert alert-info" role="status">
              Mạng trường đang có nhiều bạn vào cùng lúc, bạn vẫn có thể nhập tên và bấm{' '}
              <strong>Tham gia ngay</strong>, hoặc thử lại sau vài giây.
            </div>
          )}
          {roomInfo.checked && roomInfo.networkError && pin.length === 6 && (
            <div className="alert alert-info" role="status">
              Chưa kiểm tra được trạng thái phòng lúc này, bạn vẫn có thể nhập tên và bấm{' '}
              <strong>Tham gia ngay</strong>.
            </div>
          )}
          {roomInfo.checked &&
            !roomInfo.exists &&
            !roomInfo.rateLimited &&
            !roomInfo.networkError &&
            pin.length === 6 && (
              <div className="alert alert-err">Không tìm thấy phòng {pin} (hoặc phòng đã tự xóa).</div>
            )}

          {joinErr && (
            <div className="alert alert-err" role="alert">
              {joinErr}
            </div>
          )}

          <button type="submit" className="btn btn-accent btn-lg btn-block" disabled={joining}>
            {joining ? 'Đang vào phòng...' : 'Tham gia ngay →'}
          </button>
        </form>
        </main>
      </div>
    );
  }

  const isPaused = Boolean(state && state.phase === 'QUESTION' && state.pausedRemainingMs !== null);
  const alreadyConfirmed = Boolean(state && (state.hasAnswered || confirmedIdx === state.questionIndex));
  const isSubmitting = Boolean(state && !alreadyConfirmed && pendingSubmitIdx === state.questionIndex);
  const controlsLocked = isPaused || isSubmitting;

  return (
    <div className="player-shell">
      <a href="#main-content" className="skip-link">
        Bỏ qua tới nội dung chính
      </a>
      <header className="player-topbar">
        <span className="player-name-tag">{state?.playerName ?? session.playerName}</span>
        <span className="player-score-tag">{state?.score ?? 0} đ</span>
      </header>
      <main id="main-content" tabIndex={-1} className="player-main">

      {connStatus === 'reconnecting' && (
        <div className="alert alert-err" role="status">
          Đang tự động nối lại mạng, điểm số của bạn vẫn được giữ nguyên...
        </div>
      )}
      {toast && (
        <div className="alert alert-info" role="status">
          {toast}
        </div>
      )}

      {!state ? (
        <div className="card player-card center-text">
          <p className="lead">Đang kết nối vào phòng {session.pin}...</p>
        </div>
      ) : state.phase === 'LOBBY' ? (
        <div className="card player-card stack-md center-text">
          <span className="meta-tag meta-tag-ok">Đã vào phòng thành công!</span>
          <h1>{state.title}</h1>
          <p className="lead">
            Xin chào <strong>{state.playerName}</strong>! Hãy nhìn lên màn hình và chờ giáo viên bấm bắt đầu.
          </p>
          <p className="muted">Hiện có {state.totalPlayers} bạn trong phòng.</p>
        </div>
      ) : state.phase === 'QUESTION' && state.currentQuestion ? (
        <div className="player-stage stack-sm">
          <div className="arena-status-bar">
            <span className="stage-meta">
              Câu {state.questionIndex + 1}/{state.totalQuestions}
            </span>
            <span className={`timer-box ${secondsLeft <= 5 ? 'urgent' : ''}`}>
              {state.pausedRemainingMs !== null ? `⏸ ${secondsLeft}s` : `${secondsLeft}s`}
            </span>
          </div>

          {alreadyConfirmed ? (
            <div className="card player-card stack-sm center-text">
              <h2>✓ Máy chủ đã nhận câu trả lời!</h2>
              <p className="muted">Chờ cả lớp trả lời xong để xem đáp án và điểm số.</p>
            </div>
          ) : (
            <>
              {isPaused && (
                <div className="alert alert-info" role="status">
                  ⏸ Giáo viên đang tạm dừng đồng hồ, chờ tiếp tục để chọn đáp án.
                </div>
              )}
              {isSubmitting && (
                <div className="alert alert-info" role="status">
                  Đang gửi câu trả lời lên máy chủ...
                </div>
              )}

              <div className="card player-q-card">
                <p className="player-q-text">
                  <MathText text={state.currentQuestion.question} />
                </p>
                {state.currentQuestion.image && (
                  <img
                    src={state.currentQuestion.image}
                    alt={`Hình câu ${state.questionIndex + 1}`}
                    className="player-q-img"
                  />
                )}
              </div>

              {(state.currentQuestion.type === 'ABCD' || state.currentQuestion.type === 'VOTING') &&
                state.currentQuestion.options && (
                  <div className="player-tile-grid">
                    {state.currentQuestion.options.map((opt) => {
                      const th = getTileTheme(opt.index);
                      return (
                        <button
                          key={opt.index}
                          type="button"
                          className="player-tile"
                          disabled={controlsLocked}
                          style={{ backgroundColor: th.bg, color: th.fg }}
                          onClick={() =>
                            submitAnswer(
                              state.currentQuestion!.type === 'VOTING'
                                ? { type: 'VOTING', choice: opt.index }
                                : { type: 'ABCD', choice: opt.index },
                            )
                          }
                        >
                          <span className="tile-sym" aria-hidden="true">
                            {th.symbol}
                          </span>
                          <span className="tile-label">
                            {state.currentQuestion!.showAnswersOnPhone ? (
                              <MathText text={opt.answer} />
                            ) : (
                              `Đáp án ${th.letter}`
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

              {state.currentQuestion.type === 'CHECK' && state.currentQuestion.options && (
                <div className="stack-sm">
                  <p className="muted center-text">Chọn tất cả đáp án đúng rồi bấm Gửi:</p>
                  <div className="player-tile-grid">
                    {state.currentQuestion.options.map((opt) => {
                      const th = getTileTheme(opt.index);
                      const checked = selectedChecks.includes(opt.index);
                      return (
                        <button
                          key={opt.index}
                          type="button"
                          className={`player-tile ${checked ? 'tile-selected' : ''}`}
                          disabled={controlsLocked}
                          style={{ backgroundColor: th.bg, color: th.fg }}
                          aria-pressed={checked}
                          onClick={() =>
                            setSelectedChecks((prev) =>
                              prev.includes(opt.index)
                                ? prev.filter((x) => x !== opt.index)
                                : [...prev, opt.index],
                            )
                          }
                        >
                          <span className="tile-sym" aria-hidden="true">
                            {checked ? '☑' : '☐'}
                          </span>
                          <span className="tile-label">
                            {state.currentQuestion!.showAnswersOnPhone ? (
                              <MathText text={opt.answer} />
                            ) : (
                              `${th.symbol} ${th.letter}`
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-lg btn-block"
                    disabled={controlsLocked || selectedChecks.length === 0}
                    onClick={() => submitAnswer({ type: 'CHECK', choices: selectedChecks })}
                  >
                    {isSubmitting ? 'Đang gửi...' : `Gửi đáp án (${selectedChecks.length} ô)`}
                  </button>
                </div>
              )}

              {state.currentQuestion.type === 'TEXT' && (
                <div className="card stack-sm">
                  <label htmlFor="p-text-ans" className="field-label">
                    Nhập câu trả lời của bạn:
                  </label>
                  <input
                    id="p-text-ans"
                    type="text"
                    className="input input-lg"
                    disabled={controlsLocked}
                    maxLength={LIMITS.MAX_TEXT_SUBMISSION_LENGTH}
                    placeholder="Gõ đáp án..."
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !controlsLocked && textDraft.trim()) {
                        submitAnswer({ type: 'TEXT', text: textDraft });
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-lg btn-block"
                    disabled={controlsLocked || !textDraft.trim()}
                    onClick={() => submitAnswer({ type: 'TEXT', text: textDraft })}
                  >
                    {isSubmitting ? 'Đang gửi...' : 'Gửi câu trả lời'}
                  </button>
                </div>
              )}

              {state.currentQuestion.type === 'ORDER' && (
                <div className="card stack-sm">
                  <p className="muted">Dùng nút ↑ ↓ để xếp đúng thứ tự từ trên xuống dưới:</p>
                  {orderDraft.map((item, pos) => (
                    <div key={item.token} className="order-row">
                      <span className="order-text">
                        <strong>{pos + 1}.</strong> <MathText text={item.answer} />
                      </span>
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm btn-icon"
                          aria-label={`Đưa mục ${pos + 1} lên`}
                          disabled={controlsLocked || pos === 0}
                          onClick={() => {
                            const c = [...orderDraft];
                            const t = c[pos - 1]!;
                            c[pos - 1] = c[pos]!;
                            c[pos] = t;
                            setOrderDraft(c);
                          }}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm btn-icon"
                          aria-label={`Đưa mục ${pos + 1} xuống`}
                          disabled={controlsLocked || pos === orderDraft.length - 1}
                          onClick={() => {
                            const c = [...orderDraft];
                            const t = c[pos + 1]!;
                            c[pos + 1] = c[pos]!;
                            c[pos] = t;
                            setOrderDraft(c);
                          }}
                        >
                          ↓
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-primary btn-lg btn-block"
                    disabled={controlsLocked}
                    onClick={() =>
                      submitAnswer({ type: 'ORDER', tokens: orderDraft.map((i) => i.token) })
                    }
                  >
                    {isSubmitting ? 'Đang gửi...' : 'Gửi thứ tự'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ) : state.phase === 'REVEAL' || state.phase === 'LEADERBOARD' ? (
        <div className="card player-card stack-md center-text">
          {!state.hasAnswered ? (
            <div className="result-banner neutral">
              <h1>{state.revealed?.type === 'VOTING' ? 'Chưa gửi bình chọn' : 'Chưa nộp bài'}</h1>
              <p className="muted">
                {state.revealed?.type === 'VOTING'
                  ? 'Bạn chưa kịp bình chọn ở câu này.'
                  : 'Bạn chưa kịp gửi đáp án ở câu này, cố lên ở câu tiếp theo nhé!'}
              </p>
            </div>
          ) : (
            <>
              {state.myLastResult?.isCorrect === true && (
                <div className="result-banner good">
                  <h1>✓ Chính xác!</h1>
                  <p className="big-score">+{state.myLastResult.points} điểm</p>
                </div>
              )}
              {state.myLastResult?.isCorrect === false && (
                <div className="result-banner bad">
                  <h1>Chưa đúng</h1>
                  <p>
                    {state.myLastResult.points > 0
                      ? `Điểm từng phần: +${state.myLastResult.points}đ`
                      : 'Cố lên ở câu tiếp theo nhé!'}
                  </p>
                </div>
              )}
              {state.myLastResult?.isCorrect === null && (
                <div className="result-banner neutral">
                  <h1>Đã ghi nhận bình chọn</h1>
                  <p className="muted">Câu bình chọn không tính điểm.</p>
                </div>
              )}
            </>
          )}
          <p className="lead">
            Tổng điểm: <strong>{state.score}</strong> · Hạng{' '}
            <strong>
              {state.rank}/{state.totalPlayers}
            </strong>
          </p>
          {state.revealed?.explanation && (
            <div className="explain-box left-text">
              <strong>Giải thích: </strong>
              <MathText text={state.revealed.explanation} />
            </div>
          )}
          <p className="muted">Chờ giáo viên chuyển sang câu tiếp theo...</p>
        </div>
      ) : (
        /* FINISHED */
        <div className="card player-card stack-md center-text">
          <h1>🎉 Hoàn thành!</h1>
          <p className="big-score">{state.score} điểm</p>
          <p className="lead">
            Hạng của bạn:{' '}
            <strong>
              #{state.rank} / {state.totalPlayers}
            </strong>
          </p>
          {state.topPlayers.length > 0 && (
            <ol className="lb-list left-text">
              {state.topPlayers.map((tp) => (
                <li key={tp.rank} className="lb-row">
                  <span className="rank-num">#{tp.rank}</span>
                  <span className="lb-name">{tp.name}</span>
                  <strong>{tp.score} đ</strong>
                </li>
              ))}
            </ol>
          )}
          <button
            type="button"
            className="btn btn-primary btn-lg btn-block"
            onClick={() => {
              clearPlayerSession(session.pin);
              if (teacherLocked) {
                handleResetToPinEntry();
              } else {
                onExit();
              }
            }}
          >
            {teacherLocked ? 'Vào phòng khác' : 'Thoát về trang chủ'}
          </button>
        </div>
      )}
      </main>
    </div>
  );
}
