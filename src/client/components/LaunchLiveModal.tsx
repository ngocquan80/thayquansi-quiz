// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_ROOM_SETTINGS,
  type AppPublicConfig,
  type QuizDeck,
  type RoomSettings,
} from '../../shared/types';
import { validateQuizDeckForLive } from '../../shared/validation';
import { TurnstileBox } from './TurnstileBox';
import { createLiveRoom, type ApiError } from '../lib/api';

interface LaunchLiveModalProps {
  deck: QuizDeck;
  config: AppPublicConfig;
  onClose: () => void;
  onCreated: (res: { pin: string; hostToken: string; title: string }) => void;
  onFallbackOffline: (deck: QuizDeck) => void;
}

export function LaunchLiveModal({
  deck,
  config,
  onClose,
  onCreated,
  onFallbackOffline,
}: LaunchLiveModalProps) {
  const [settings, setSettings] = useState<RoomSettings>({ ...DEFAULT_ROOM_SETTINGS });
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetCount, setTurnstileResetCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>('');
  const [authExpired, setAuthExpired] = useState(false);
  const [showOfflineFallback, setShowOfflineFallback] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const backdropDownRef = useRef(false);

  // Abort any in-flight room creation if the modal unmounts
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  // Focus trap, Escape dismissal, and focus restoration (WCAG 2.1.1 / 2.4.3)
  useEffect(() => {
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialogEl = dialogRef.current;
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

    const getFocusables = (): HTMLElement[] => {
      if (!dialogEl) return [];
      return Array.from(dialogEl.querySelectorAll<HTMLElement>(selector)).filter((el) => {
        if (el === document.activeElement) return true;
        if (el.offsetParent === null) return false;
        const cs = window.getComputedStyle(el);
        return cs.visibility !== 'hidden' && cs.display !== 'none';
      });
    };

    const initial = getFocusables()[0];
    if (initial) initial.focus();
    else dialogEl?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        abortRef.current?.abort();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = getFocusables();
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !dialogEl?.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogEl?.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (prevFocused?.isConnected) {
        prevFocused.focus();
      }
    };
  }, []);

  const deckValidation = useMemo(
    () =>
      validateQuizDeckForLive({
        title: deck.title,
        questions: deck.questions,
        settings,
      }),
    [deck, settings],
  );

  const needsToken = config.turnstileRequired;
  const canSubmit =
    !busy &&
    deckValidation.ok &&
    (!needsToken || (Boolean(config.turnstileSiteKey) && Boolean(turnstileToken)));

  const handleLaunch = async () => {
    if (!deckValidation.ok) {
      setError(deckValidation.message);
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError('');
    setAuthExpired(false);
    setShowOfflineFallback(false);
    try {
      const res = await createLiveRoom(deck, settings, turnstileToken, ctrl.signal);
      if (ctrl.signal.aborted || !mountedRef.current) return;
      onCreated({ pin: res.pin, hostToken: res.hostToken, title: deck.title });
    } catch (e) {
      if (ctrl.signal.aborted || !mountedRef.current) return;
      const apiErr = e as Partial<ApiError>;
      setError(apiErr.message ?? 'Không thể kết nối máy chủ. Thầy/cô có thể chuyển sang Chiếu lớp ngoại tuyến.');
      setAuthExpired(apiErr.status === 401 && apiErr.code === 'teacher_auth_required');
      setShowOfflineFallback(true);
      // Turnstile tokens are strictly single-use: always reset after any failed submission
      if (needsToken) {
        setTurnstileToken('');
        setTurnstileResetCount((n) => n + 1);
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleClose = () => {
    abortRef.current?.abort();
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onPointerDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const shouldClose = backdropDownRef.current && e.target === e.currentTarget;
        backdropDownRef.current = false;
        if (shouldClose) handleClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="launch-title"
        tabIndex={-1}
        className="card modal-box stack-md"
      >
        <div className="section-head">
          <h2 id="launch-title">Mở phòng chơi Live (PIN / QR)</h2>
          <button type="button" className="btn-icon-del" aria-label="Đóng hộp thoại" onClick={handleClose}>
            ×
          </button>
        </div>

        <p className="muted">
          Bộ đề: <strong>{deck.title}</strong> ({deck.questions.length} câu) · Tối đa{' '}
          <strong>{config.maxPlayersPerRoom} học sinh</strong> · Tự xóa sạch khi đóng phòng hoặc sau{' '}
          <strong>{Math.round(config.roomIdleTtlMinutes / 60)} giờ</strong> không hoạt động (tối đa{' '}
          <strong>{Math.round((config.roomMaxLifetimeMinutes ?? 240) / 60)} giờ</strong> từ lúc mở).
        </p>

        <div className="stack-xs">
          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.speedScoring}
              onChange={(e) => setSettings((s) => ({ ...s, speedScoring: e.target.checked }))}
            />
            <span>
              <strong>Tính điểm theo tốc độ trả lời</strong> (500–1.000đ/câu đúng; tắt để mọi câu đúng đều 1.000đ)
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.partialCheckScoring}
              onChange={(e) => setSettings((s) => ({ ...s, partialCheckScoring: e.target.checked }))}
            />
            <span>
              <strong>Chấm điểm từng phần cho câu Chọn nhiều (CHECK)</strong>
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.showAnswersOnPhone}
              onChange={(e) => setSettings((s) => ({ ...s, showAnswersOnPhone: e.target.checked }))}
            />
            <span>
              <strong>Hiện chữ đáp án trên điện thoại HS</strong> (tắt để chỉ hiện 4 nút màu ▲◆●■, buộc HS nhìn lên bảng)
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.askStudentCode}
              onChange={(e) => setSettings((s) => ({ ...s, askStudentCode: e.target.checked }))}
            />
            <span>
              <strong>Gợi ý HS nhập STT + Tên</strong> (mặc định tắt — HS chỉ nhập biệt danh/tên ngắn)
            </span>
          </label>
        </div>

        {!deckValidation.ok ? (
          <div className="alert alert-err" role="alert">
            <strong>Bộ đề chưa đủ điều kiện mở phòng Live:</strong> {deckValidation.message}
          </div>
        ) : needsToken ? (
          <TurnstileBox
            siteKey={config.turnstileSiteKey}
            onToken={setTurnstileToken}
            resetTrigger={turnstileResetCount}
          />
        ) : (
          <p className="hint-ok">Đang chạy chế độ thử nghiệm cục bộ (bỏ qua Turnstile trên localhost).</p>
        )}

        {error && (
          <div className="alert alert-err stack-xs" role="alert">
            <span>{error}</span>
            {authExpired && (
              <a href="/login" className="btn btn-primary">
                Đăng nhập lại khu vực Giáo viên →
              </a>
            )}
            {showOfflineFallback && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  abortRef.current?.abort();
                  onFallbackOffline(deck);
                }}
              >
                Chuyển ngay sang Chiếu lớp ngoại tuyến →
              </button>
            )}
          </div>
        )}

        <div className="btn-row modal-foot">
          <button type="button" className="btn btn-ghost" onClick={handleClose}>
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              abortRef.current?.abort();
              onFallbackOffline(deck);
            }}
          >
            Chiếu offline (0 mạng)
          </button>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={!canSubmit}
            onClick={() => void handleLaunch()}
          >
            {busy ? 'Đang mở phòng...' : 'Tạo mã PIN ngay ▶'}
          </button>
        </div>
      </div>
    </div>
  );
}
