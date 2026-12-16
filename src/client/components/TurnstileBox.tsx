// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Lazily mounts Cloudflare Turnstile ONLY inside the teacher's "Mở phòng Live" dialog.
// Editing, offline play, and student joining never load challenges.cloudflare.com.

import { useEffect, useRef, useState } from 'react';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    opts: {
      sitekey: string;
      action?: string;
      theme?: 'light' | 'dark' | 'auto';
      language?: string;
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  reset?: (widgetId: string) => void;
  remove?: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    // Clean up any stale/broken script element left over from an earlier network failure
    const existing = document.querySelector<HTMLScriptElement>('script[data-tqs-turnstile="1"]');
    if (existing) {
      existing.remove();
    }
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.dataset.tqsTurnstile = '1';
    s.onload = () => {
      if (window.turnstile) {
        resolve();
      } else {
        scriptPromise = null;
        s.remove();
        reject(new Error('Không khởi tạo được xác minh Turnstile (kiểm tra mạng).'));
      }
    };
    s.onerror = () => {
      scriptPromise = null;
      s.remove();
      reject(new Error('Không thể tải xác minh Turnstile (kiểm tra mạng).'));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function TurnstileBox({
  siteKey,
  onToken,
  resetTrigger = 0,
}: {
  siteKey: string;
  onToken: (token: string) => void;
  resetTrigger?: number;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  const [err, setErr] = useState<string>('');
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    setErr('');

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !boxRef.current || !window.turnstile) return;
        widgetIdRef.current = window.turnstile.render(boxRef.current, {
          sitekey: siteKey,
          action: 'create_room',
          theme: 'light',
          language: 'vi',
          callback: (tok) => {
            setErr('');
            onTokenRef.current(tok);
          },
          'expired-callback': () => onTokenRef.current(''),
          'error-callback': () => {
            onTokenRef.current('');
            setErr('Xác minh chống bot tạm gián đoạn. Thầy/cô có thể bấm thử lại hoặc chọn Chiếu lớp ngoại tuyến.');
          },
        });
      })
      .catch((e) => {
        if (!cancelled) {
          onTokenRef.current('');
          setErr(e instanceof Error ? e.message : 'Không tải được xác minh an toàn.');
        }
      });

    return () => {
      cancelled = true;
      const wid = widgetIdRef.current;
      widgetIdRef.current = null;
      if (wid && window.turnstile?.remove) {
        try {
          window.turnstile.remove(wid);
        } catch {
          // ignore
        }
      }
    };
  }, [siteKey, retryNonce]);

  useEffect(() => {
    if (resetTrigger <= 0) return;
    onTokenRef.current('');
    const wid = widgetIdRef.current;
    if (wid && window.turnstile?.reset) {
      try {
        window.turnstile.reset(wid);
      } catch {
        // Fallback: force fresh widget mount if reset throws
        setRetryNonce((n) => n + 1);
      }
    } else {
      setRetryNonce((n) => n + 1);
    }
  }, [resetTrigger]);

  if (!siteKey) {
    return (
      <p className="hint-warn">
        Chưa gắn Turnstile sitekey trên máy chủ. Dùng chế độ <strong>Chiếu lớp ngoại tuyến</strong> hoặc chạy cục bộ.
      </p>
    );
  }
  return (
    <div className="turnstile-wrap">
      <div ref={boxRef} />
      {err && (
        <div className="stack-xs">
          <p className="hint-error">{err}</p>
          <button
            type="button"
            className="btn btn-ghost btn-sm self-start"
            onClick={() => setRetryNonce((n) => n + 1)}
          >
            Thử tải lại xác minh
          </button>
        </div>
      )}
      <p className="hint-small">
        Xác minh Cloudflare Turnstile (0đ) chỉ chạy khi giáo viên mở phòng Live để chống bot phá hạn mức miễn phí. Học sinh vào chơi không bị hỏi.
      </p>
    </div>
  );
}
