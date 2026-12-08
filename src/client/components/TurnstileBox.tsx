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
    const existing = document.querySelector<HTMLScriptElement>('script[data-tqs-turnstile="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Load failed')), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.defer = true;
    s.dataset.tqsTurnstile = '1';
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error('Không thể tải xác minh Turnstile (kiểm tra mạng).'));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export function TurnstileBox({
  siteKey,
  onToken,
}: {
  siteKey: string;
  onToken: (token: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [err, setErr] = useState<string>('');

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    let widgetId: string | null = null;

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !boxRef.current || !window.turnstile) return;
        widgetId = window.turnstile.render(boxRef.current, {
          sitekey: siteKey,
          action: 'create_room',
          theme: 'light',
          language: 'vi',
          callback: (tok) => onToken(tok),
          'expired-callback': () => onToken(''),
          'error-callback': () => {
            onToken('');
            setErr('Xác minh chống bot tạm gián đoạn. Thầy/cô có thể tải lại hoặc chọn Chiếu lớp ngoại tuyến.');
          },
        });
      })
      .catch((e) => {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : 'Không tải được xác minh an toàn.');
        }
      });

    return () => {
      cancelled = true;
      if (widgetId && window.turnstile?.remove) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // ignore
        }
      }
    };
  }, [siteKey, onToken]);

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
      {err && <p className="hint-error">{err}</p>}
      <p className="hint-small">
        Xác minh Cloudflare Turnstile (0đ) chỉ chạy khi giáo viên mở phòng Live để chống bot phá hạn mức miễn phí. Học sinh vào chơi không bị hỏi.
      </p>
    </div>
  );
}
