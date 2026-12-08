// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
//
// Canonical server-side Cloudflare Turnstile verification (fail-closed).

export interface TurnstileCheckInput {
  token: unknown;
  secret: string | undefined;
  remoteIp: string | null;
  expectedAction: string;
  expectedHostnamesRaw: string | undefined;
  requestHostname: string;
  appEnv: string | undefined;
  devBypass: string | undefined;
  fetchImpl?: typeof fetch;
}

export interface TurnstileCheckResult {
  ok: boolean;
  code: string;
  message: string;
}

interface SiteverifyResponse {
  success?: boolean;
  action?: string;
  hostname?: string;
  'error-codes'?: string[];
}

export function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export async function verifyTurnstile(input: TurnstileCheckInput): Promise<TurnstileCheckResult> {
  // Dev bypass is strictly restricted to local loopback + explicit APP_ENV=local
  if (
    input.appEnv === 'local' &&
    input.devBypass === 'true' &&
    isLocalHostname(input.requestHostname)
  ) {
    return { ok: true, code: 'local_bypass', message: 'ok' };
  }

  const secret = (input.secret ?? '').trim();
  if (!secret) {
    return {
      ok: false,
      code: 'turnstile_unconfigured',
      message: 'Hệ thống xác minh chống bot chưa được cấu hình. Vui lòng thử lại sau hoặc dùng chế độ Chiếu lớp ngoại tuyến.',
    };
  }

  const allowedHostnames = new Set(
    (input.expectedHostnamesRaw ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0 && (input.appEnv === 'local' || !isLocalHostname(s))),
  );

  if (allowedHostnames.size === 0) {
    return {
      ok: false,
      code: 'turnstile_hostname_unconfigured',
      message: 'Chưa cấu hình tên miền hợp lệ cho xác minh tạo phòng.',
    };
  }

  if (typeof input.token !== 'string' || input.token.length === 0 || input.token.length > 2048) {
    return {
      ok: false,
      code: 'turnstile_missing_token',
      message: 'Vui lòng hoàn tất xác minh an toàn trước khi mở phòng Live.',
    };
  }

  const params = new URLSearchParams({
    secret,
    response: input.token,
  });
  if (input.remoteIp) {
    params.set('remoteip', input.remoteIp);
  }

  const doFetch = input.fetchImpl ?? fetch;
  let result: SiteverifyResponse;
  try {
    const resp = await doFetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: params,
    });
    if (!resp.ok) {
      return {
        ok: false,
        code: 'turnstile_upstream_http',
        message: 'Không thể xác minh chống bot lúc này. Vui lòng bấm thử lại.',
      };
    }
    result = (await resp.json()) as SiteverifyResponse;
  } catch {
    return {
      ok: false,
      code: 'turnstile_network_error',
      message: 'Mạng xác minh tạm gián đoạn. Vui lòng bấm thử lại hoặc chọn Chiếu lớp ngoại tuyến.',
    };
  }

  const returnedHost = typeof result.hostname === 'string' ? result.hostname.toLowerCase() : '';
  if (
    result.success !== true ||
    result.action !== input.expectedAction ||
    !allowedHostnames.has(returnedHost)
  ) {
    return {
      ok: false,
      code: 'turnstile_rejected',
      message: 'Xác minh an toàn không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
    };
  }

  return { ok: true, code: 'verified', message: 'ok' };
}
