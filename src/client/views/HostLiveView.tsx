// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Live Teacher / Projector Console (WebSocket Hibernation + heartbeat ping/pong + instant wipe).

import { useEffect, useRef, useState } from 'react';
import { getTileTheme } from '../../shared/palette';
import { buildCsvReport } from '../../shared/scoring';
import {
  LIMITS,
  QUESTION_TYPE_LABELS,
  type HostCommand,
  type RoomExportPayload,
  type RoomSnapshotForHost,
  type ServerMessage,
} from '../../shared/types';
import { MathText } from '../components/MathText';
import { QrCodeSvg } from '../components/QrCodeSvg';
import { buildRoomWsUrl, closeLiveRoom, getRoomStatus, type ApiError } from '../lib/api';
import { isSoundMuted, setSoundMuted, soundFx } from '../lib/audio';
import { exportResultsToExcel } from '../lib/excel';
import { triggerFileDownload } from '../lib/offline-html';
import { clearHostSession } from '../lib/storage';

interface HostLiveViewProps {
  pin: string;
  hostToken: string;
  onExit: () => void;
}

export function HostLiveView({ pin, hostToken, onExit }: HostLiveViewProps) {
  const [state, setState] = useState<RoomSnapshotForHost | null>(null);
  const [connStatus, setConnStatus] = useState<'connecting' | 'open' | 'reconnecting' | 'closed'>('connecting');
  const [notice, setNotice] = useState('');
  const [closeErr, setCloseErr] = useState('');
  const [closing, setClosing] = useState(false);
  const [closedReason, setClosedReason] = useState('');
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [muted, setMuted] = useState(isSoundMuted());
  const [copied, setCopied] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const pendingExportFmt = useRef<'xlsx' | 'csv' | null>(null);
  const autoRevealedRef = useRef<number>(-1);
  const closedByUserRef = useRef(false);
  const stateRef = useRef<RoomSnapshotForHost | null>(null);
  stateRef.current = state;

  const sendCmd = (cmd: HostCommand) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(cmd));
    }
  };

  useEffect(() => {
    let alive = true;
    let retryTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;
    let lastSoundKey = '';

    const connect = () => {
      if (!alive || closedByUserRef.current) return;
      setConnStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const ws = new WebSocket(buildRoomWsUrl(pin));
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        // First-frame auth (keeps hostToken out of URL query strings)
        ws.send(JSON.stringify({ type: 'auth', role: 'host', token: hostToken }));
        setConnStatus('open');
        setNotice('');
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
        if (msg.type === 'host_state') {
          setClockOffsetMs(msg.serverNow - Date.now());
          setState(msg.state);
          const soundKey = `${msg.state.phase}:${msg.state.questionIndex}`;
          if (soundKey !== lastSoundKey) {
            lastSoundKey = soundKey;
            if (msg.state.phase === 'REVEAL') soundFx.reveal();
            if (msg.state.phase === 'FINISHED') soundFx.podium();
          }
        } else if (msg.type === 'answer_progress') {
          setState((prev) =>
            prev && prev.questionIndex === msg.questionIndex
              ? { ...prev, answeredCount: msg.answeredCount }
              : prev,
          );
        } else if (msg.type === 'export_data') {
          const fmt = pendingExportFmt.current ?? 'xlsx';
          pendingExportFmt.current = null;
          void handleDownloadExport(msg.payload, fmt);
        } else if (msg.type === 'room_closed') {
          closedByUserRef.current = true;
          clearHostSession(pin);
          setClosedReason(msg.reason);
          setConnStatus('closed');
        } else if (msg.type === 'error') {
          setNotice(msg.message);
        }
      };

      ws.onclose = (ev) => {
        if (pingTimer) window.clearInterval(pingTimer);
        if (!alive || closedByUserRef.current) return;
        if (ev.code === 4401) {
          closedByUserRef.current = true;
          clearHostSession(pin);
          setClosedReason('Phiên điều khiển giáo viên không hợp lệ hoặc phòng đã tự xóa.');
          setConnStatus('closed');
          return;
        }
        attempt++;
        const delay = Math.min(8000, 1000 * attempt);
        const shouldProbe = attempt === 1 || attempt % 3 === 0;
        setConnStatus('reconnecting');
        retryTimer = window.setTimeout(async () => {
          if (!alive || closedByUserRef.current) return;
          if (shouldProbe) {
            try {
              const status = await getRoomStatus(pin);
              if (!alive || closedByUserRef.current) return;
              if (!status.exists && !status.rateLimited && !status.networkError) {
                closedByUserRef.current = true;
                clearHostSession(pin);
                setClosedReason('Phòng đã đóng hoặc đã tự xóa khỏi máy chủ.');
                setConnStatus('closed');
                return;
              }
            } catch {
              // Transient network failure; proceed to reconnect backoff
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
      try {
        wsRef.current?.close(1000, 'Host navigated away');
      } catch {
        // ignore
      }
    };
  }, [pin, hostToken]);

  // Countdown tick synced with serverNow
  useEffect(() => {
    if (!state || state.phase !== 'QUESTION') return;
    const update = () => {
      if (state.pausedRemainingMs !== null) {
        setSecondsLeft(Math.ceil(state.pausedRemainingMs / 1000));
        return;
      }
      if (state.questionEndsAt === null) return;
      const nowServer = Date.now() + clockOffsetMs;
      const rawRemMs = state.questionEndsAt - nowServer;
      const remMs = Math.max(0, rawRemMs);
      const sec = Math.ceil(remMs / 1000);
      setSecondsLeft((prev) => {
        if (sec > 0 && sec <= 5 && sec < prev) soundFx.tick();
        return sec;
      });
      // Wait past the server's 1.5s 4G submission grace window and only mark revealed when WS is OPEN
      if (
        rawRemMs <= -1600 &&
        autoRevealedRef.current !== state.questionIndex &&
        wsRef.current?.readyState === WebSocket.OPEN
      ) {
        autoRevealedRef.current = state.questionIndex;
        sendCmd({ type: 'reveal_answer' });
      }
    };
    update();
    const id = window.setInterval(update, 250);
    return () => window.clearInterval(id);
  }, [state?.phase, state?.questionIndex, state?.questionEndsAt, state?.pausedRemainingMs, clockOffsetMs]);

  // Presenter clicker / keyboard shortcuts (Space, ArrowRight/PageDown)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if (!s || closedByUserRef.current || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === ' ' && target?.closest('button, a[href], summary, [role="button"]')) return;

      const isNext = e.key === 'ArrowRight' || e.key === 'PageDown';
      const isSpace = e.key === ' ';
      if (!isNext && !isSpace) return;

      if (s.phase === 'LOBBY' && isNext && s.players.length > 0) {
        e.preventDefault();
        sendCmd({ type: 'start_game' });
      } else if (s.phase === 'QUESTION') {
        e.preventDefault();
        if (isSpace) sendCmd({ type: 'toggle_pause' });
        else sendCmd({ type: 'reveal_answer' });
      } else if (s.phase === 'REVEAL' || s.phase === 'LEADERBOARD') {
        e.preventDefault();
        sendCmd({ type: 'next_question' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleDownloadExport = async (payload: RoomExportPayload, fmt: 'xlsx' | 'csv') => {
    if (fmt === 'csv') {
      const csv = buildCsvReport(payload);
      triggerFileDownload(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        `ket-qua-quiz-${payload.pin}.csv`,
      );
      setNotice('Đã tải bảng điểm CSV (UTF-8 BOM cho Excel).');
      return;
    }
    await exportResultsToExcel(payload);
    setNotice('Đã tải bảng điểm Excel (.xlsx) thành công!');
  };

  const requestExport = (fmt: 'xlsx' | 'csv') => {
    pendingExportFmt.current = fmt;
    sendCmd({ type: 'request_export' });
  };

  const handleCloseAndWipe = async () => {
    if (closing) return;
    if (
      !window.confirm(
        'Đóng phòng và XÓA SẠCH toàn bộ dữ liệu phiên chơi ngay bây giờ?\n(Nếu cần giữ bảng điểm, hãy bấm Tải Excel trước khi đóng!)',
      )
    ) {
      return;
    }
    setClosing(true);
    setCloseErr('');
    try {
      const res = await closeLiveRoom(pin, hostToken);
      closedByUserRef.current = true;
      clearHostSession(pin);
      try {
        wsRef.current?.close(1000, 'Host closed room');
      } catch {
        // ignore
      }
      setClosedReason(
        res.alreadyClosed
          ? 'Phòng đã đóng và dữ liệu tạm trên máy chủ đã được xóa sạch.'
          : 'Đã đóng phòng và xóa trắng 100% dữ liệu tạm trên máy chủ.',
      );
      setConnStatus('closed');
    } catch (err) {
      const apiErr = err as Partial<ApiError>;
      const detail =
        apiErr.message ?? 'Không thể kết nối tới máy chủ (mạng đang gián đoạn).';
      setCloseErr(
        `Chưa xác nhận được máy chủ đã xóa phòng (${detail}) Phiên điều khiển vẫn được giữ nguyên; vui lòng bấm "Đóng & xóa phòng" lại khi mạng ổn định. Nếu không đóng thủ công, phòng sẽ tự hủy sau 2 giờ không hoạt động (tối đa 4 giờ từ lúc mở).`,
      );
    } finally {
      setClosing(false);
    }
  };

  const joinUrl = `${window.location.origin}/vao?pin=${pin}`;
  const displayHost = window.location.host;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice(`Sao chép đường dẫn: ${joinUrl}`);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  if (closedReason) {
    return (
      <div className="arena-shell">
        <main id="main-content" tabIndex={-1} className="arena-main">
          <div className="card arena-card stack-md center-text">
            <h1>Phòng {pin} đã đóng &amp; tự xóa</h1>
            <p className="lead">{closedReason}</p>
            <button type="button" className="btn btn-primary btn-lg" onClick={onExit}>
              ← Về trang chủ
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="arena-shell">
      <a href="#main-content" className="skip-link">
        Bỏ qua tới nội dung chính
      </a>
      <header className="arena-topbar">
        <div className="btn-row">
          <span className="pin-tag">PIN: {pin.slice(0, 3)} {pin.slice(3)}</span>
          <strong className="arena-title-short">{state?.title ?? 'Đang kết nối phòng...'}</strong>
          {connStatus === 'reconnecting' && <span className="meta-tag meta-tag-bronze">Đang nối lại mạng...</span>}
        </div>
        <div className="btn-row">
          {state && (
            <button
              type="button"
              className={`btn btn-sm ${state.locked ? 'btn-accent' : 'btn-ghost'}`}
              onClick={() => sendCmd({ type: 'toggle_lock', locked: !state.locked })}
            >
              {state.locked ? '🔒 Đang khóa phòng' : '🔓 Đang mở'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              const n = !muted;
              setMuted(n);
              setSoundMuted(n);
            }}
          >
            {muted ? '🔇 Tắt tiếng' : '🔊 Có tiếng'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={toggleFullscreen}>
            ⛶ Toàn màn hình
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={closing}
            onClick={() => void handleCloseAndWipe()}
          >
            {closing ? 'Đang xóa phòng...' : 'Đóng & xóa phòng'}
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="arena-main">
        {closeErr && (
          <div className="alert alert-err arena-alert stack-xs" role="alert">
            <span>{closeErr}</span>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={closing}
                onClick={() => void handleCloseAndWipe()}
              >
                {closing ? 'Đang thử lại...' : 'Thử đóng & xóa lại'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCloseErr('')}
              >
                Ẩn thông báo
              </button>
            </div>
          </div>
        )}
        {notice && (
          <div className="alert alert-info arena-alert" role="status">
            {notice}
          </div>
        )}

        {!state ? (
          <div className="card arena-card center-text">
            <p className="lead">Đang kết nối tới phòng chơi {pin}...</p>
          </div>
        ) : state.phase === 'LOBBY' ? (
          <div className="lobby-grid">
            <section className="card lobby-join-panel stack-md">
              <p className="eyebrow">Học sinh mở trình duyệt tại</p>
              <div className="join-domain">{displayHost}</div>
              <div className="pin-giant" aria-label={`Mã PIN phòng ${pin}`}>
                {pin.slice(0, 3)}&nbsp;{pin.slice(3)}
              </div>
              <div className="qr-center">
                <QrCodeSvg value={joinUrl} size={220} label={`Mã QR vào phòng ${pin}`} />
              </div>
              <div className="btn-row center-row">
                <button type="button" className="btn btn-secondary" onClick={() => void copyLink()}>
                  {copied ? '✓ Đã sao chép link!' : 'Sao chép link mời lớp'}
                </button>
              </div>
              <p className="hint-small center-text">
                Tự hủy sạch dữ liệu khi giáo viên bấm đóng phòng, hoặc sau 2 giờ không hoạt động (tối đa 4 giờ từ lúc mở).
              </p>
            </section>

            <section className="card lobby-players-panel stack-md">
              <div className="section-head">
                <div>
                  <h2>
                    Sảnh chờ: {state.players.length} / {LIMITS.MAX_PLAYERS_PER_ROOM} học sinh
                  </h2>
                  <p className="muted">
                    {state.totalQuestions} câu hỏi · Bấm dấu <strong>×</strong> cạnh tên để mời người lạ ra khỏi phòng.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={() => sendCmd({ type: 'start_game' })}
                >
                  Bắt đầu câu 1 ▶
                </button>
              </div>

              {state.players.length === 0 ? (
                <div className="empty-box">
                  <p className="muted">Đang chờ học sinh nhập mã PIN hoặc quét mã QR trên bảng...</p>
                </div>
              ) : (
                <ul className="player-list" aria-label="Danh sách học sinh đã vào phòng">
                  {state.players.map((p) => (
                    <li key={p.id} className={`player-item ${p.connected ? '' : 'offline'}`}>
                      <span>{p.name}</span>
                      <button
                        type="button"
                        className="player-kick-btn"
                        aria-label={`Đuổi ${p.name} khỏi phòng`}
                        title={`Mời ${p.name} ra khỏi phòng`}
                        onClick={() => {
                          if (window.confirm(`Mời "${p.name}" rời khỏi phòng?`)) {
                            sendCmd({ type: 'kick_player', playerId: p.id });
                          }
                        }}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : state.phase === 'QUESTION' && state.currentQuestion ? (
          <div className="arena-stage stack-md">
            <div className="arena-status-bar">
              <span className="stage-meta">
                Câu {state.questionIndex + 1} / {state.totalQuestions} · {QUESTION_TYPE_LABELS[state.currentQuestion.type]}
              </span>
              <span className={`timer-box ${secondsLeft <= 5 ? 'urgent' : ''}`}>
                {state.pausedRemainingMs !== null ? `⏸ ${secondsLeft}s` : `${secondsLeft}s`}
              </span>
              <span className="stage-meta stage-answers">
                Đã trả lời: <strong>{state.answeredCount}</strong> / {state.players.length}
              </span>
            </div>

            <div className="card stage-question-card">
              <h1 className="stage-question-text">
                <MathText text={state.currentQuestion.question} />
              </h1>
              {state.currentQuestion.image && (
                <img
                  src={state.currentQuestion.image}
                  alt={`Minh họa câu ${state.questionIndex + 1}`}
                  className="stage-question-img"
                />
              )}
            </div>

            {state.currentQuestion.options && (
              <div className="tile-grid">
                {state.currentQuestion.options.map((opt) => {
                  const th = getTileTheme(opt.index);
                  return (
                    <div
                      key={opt.index}
                      className="answer-tile answer-tile-static"
                      style={{ backgroundColor: th.bg, color: th.fg }}
                    >
                      <span className="tile-sym" aria-hidden="true">
                        {th.symbol}
                      </span>
                      <span className="tile-label">
                        <MathText text={opt.answer} />
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {state.currentQuestion.type === 'TEXT' && (
              <div className="card center-text">
                <p className="lead">Học sinh đang nhập câu trả lời ngắn trên điện thoại...</p>
              </div>
            )}

            {state.currentQuestion.orderItems && (
              <div className="card stack-xs">
                <p className="muted">Các mục đang hiển thị ngẫu nhiên để học sinh sắp xếp:</p>
                {state.currentQuestion.orderItems.map((it, i) => (
                  <div key={it.token} className="order-row">
                    <span>
                      <strong>{String.fromCharCode(65 + i)}.</strong> <MathText text={it.answer} />
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="btn-row between-row">
              <button type="button" className="btn btn-secondary" onClick={() => sendCmd({ type: 'toggle_pause' })}>
                {state.pausedRemainingMs !== null ? '▶ Tiếp tục đồng hồ' : '⏸ Tạm dừng'}
              </button>
              <button
                type="button"
                className="btn btn-accent btn-lg"
                onClick={() => sendCmd({ type: 'reveal_answer' })}
              >
                Chốt &amp; Hiện đáp án →
              </button>
            </div>
          </div>
        ) : state.phase === 'REVEAL' && state.currentQuestion && state.revealed ? (
          <div className="arena-stage stack-md">
            <div className="arena-status-bar">
              <span className="stage-meta">
                Đáp án Câu {state.questionIndex + 1} / {state.totalQuestions}
              </span>
              <span className="stage-meta">
                {state.revealed.type === 'VOTING'
                  ? `${state.revealed.stats.answeredCount} lượt bình chọn`
                  : `Đúng: ${state.revealed.stats.correctCount} / ${state.revealed.stats.answeredCount} HS trả lời`}
              </span>
            </div>

            <div className="card stage-question-card">
              <h1 className="stage-question-text">
                <MathText text={state.currentQuestion.question} />
              </h1>
            </div>

            {state.currentQuestion.options && state.revealed.stats.optionCounts && (
              <div className="reveal-bars stack-xs">
                {state.currentQuestion.options.map((opt) => {
                  const th = getTileTheme(opt.index);
                  const count = state.revealed!.stats.optionCounts![opt.index] ?? 0;
                  const denom = Math.max(1, state.revealed!.stats.answeredCount);
                  const pct = Math.round((count / denom) * 100);
                  const isRight = state.revealed!.correctIndices?.includes(opt.index) ?? false;
                  return (
                    <div
                      key={opt.index}
                      className={`reveal-bar-row ${isRight ? 'is-right' : state.revealed!.type !== 'VOTING' ? 'is-dim' : ''}`}
                    >
                      <div className="reveal-bar-head">
                        <span className="ans-tag" style={{ background: th.bg, color: th.fg }}>
                          {th.symbol} {th.letter}
                        </span>
                        <span className="reveal-bar-label">
                          <MathText text={opt.answer} /> {isRight ? ' ✓ ĐÚNG' : ''}
                        </span>
                        <strong>
                          {count} ({pct}%)
                        </strong>
                      </div>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${pct}%`, backgroundColor: th.bg }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {state.revealed.type === 'TEXT' && (
              <div className="card stack-sm">
                <p className="reveal-text-ans">
                  Đáp án đúng: <strong>{(state.revealed.acceptedTexts ?? []).join('  |  ')}</strong>
                </p>
                {state.revealed.stats.topTextAnswers && state.revealed.stats.topTextAnswers.length > 0 && (
                  <div className="tally-list">
                    {state.revealed.stats.topTextAnswers.map((t) => (
                      <span key={t.text} className="meta-tag">
                        {t.text} × {t.count}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {state.revealed.type === 'ORDER' && state.revealed.correctOrder && (
              <div className="card stack-xs">
                <strong>Thứ tự đúng:</strong>
                <ol className="order-reveal-list">
                  {state.revealed.correctOrder.map((text, i) => (
                    <li key={i}>
                      <MathText text={text} />
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {state.revealed.explanation && (
              <div className="card explain-box">
                <strong>Giải thích: </strong>
                <MathText text={state.revealed.explanation} />
              </div>
            )}

            <div className="btn-row between-row">
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                onClick={() => sendCmd({ type: 'show_leaderboard' })}
              >
                Xem Bảng xếp hạng
              </button>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => sendCmd({ type: 'next_question' })}
              >
                {state.questionIndex + 1 < state.totalQuestions ? 'Câu tiếp theo →' : 'Vinh danh Top 3 🏆'}
              </button>
            </div>
          </div>
        ) : state.phase === 'LEADERBOARD' ? (
          <div className="arena-stage stack-md">
            <div className="card arena-card stack-md">
              <h1 className="center-text">
                Bảng xếp hạng sau Câu {state.questionIndex + 1} / {state.totalQuestions}
              </h1>
              <ol className="lb-list">
                {state.players.slice(0, 5).map((p, i) => (
                  <li key={p.id} className={`lb-row rank-${i + 1}`}>
                    <span className="rank-num">#{i + 1}</span>
                    <span className="lb-name">
                      {p.name}
                      {p.streak >= 2 && <span className="streak-tag">🔥 {p.streak}</span>}
                    </span>
                    <span className="lb-delta">{p.lastPoints > 0 ? `+${p.lastPoints}` : ''}</span>
                    <strong className="lb-score">{p.score} đ</strong>
                  </li>
                ))}
              </ol>
              <div className="btn-row center-row">
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={() => sendCmd({ type: 'next_question' })}
                >
                  {state.questionIndex + 1 < state.totalQuestions ? 'Câu tiếp theo →' : 'Tổng kết & Vinh danh 🏆'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* FINISHED */
          <div className="arena-stage stack-md">
            <div className="card arena-card stack-md">
              <h1 className="center-text">🏆 Kết thúc trò chơi: Vinh danh</h1>
              <p className="muted center-text">
                <strong>Lưu ý quan trọng:</strong> Hãy bấm tải bảng điểm <strong>Excel / CSV</strong> về máy
                trước khi đóng phòng (sau khi đóng, dữ liệu sẽ tự hủy 100%).
              </p>

              <div className="podium-row">
                {state.players.slice(0, 3).map((p, i) => (
                  <div key={p.id} className={`podium-card p-${i + 1}`}>
                    <span className="podium-medal">{i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'}</span>
                    <strong className="podium-name">{p.name}</strong>
                    <span className="podium-pts">{p.score} điểm</span>
                    <span className="muted">{p.correctCount} câu đúng</span>
                  </div>
                ))}
              </div>

              <div className="btn-row center-row">
                <button type="button" className="btn btn-primary btn-lg" onClick={() => requestExport('xlsx')}>
                  ⬇ Tải bảng điểm Excel (.xlsx)
                </button>
                <button type="button" className="btn btn-secondary btn-lg" onClick={() => requestExport('csv')}>
                  ⬇ Tải bảng điểm CSV
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-lg"
                  disabled={closing}
                  onClick={() => void handleCloseAndWipe()}
                >
                  {closing ? 'Đang xóa phòng...' : 'Đóng & xóa sạch phòng'}
                </button>
              </div>

              {state.players.length > 0 && (
                <div className="table-wrap">
                  <table className="result-table">
                    <thead>
                      <tr>
                        <th>Hạng</th>
                        <th>Tên hiển thị</th>
                        <th>Số câu đúng</th>
                        <th>Tổng điểm</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.players.map((p, i) => (
                        <tr key={p.id}>
                          <td>{i + 1}</td>
                          <td>{p.name}</td>
                          <td>{p.correctCount}</td>
                          <td>
                            <strong>{p.score}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
