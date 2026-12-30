// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Fail-closed teacher password gate for quiz.thayquansi.id.vn (leaves student /vao PIN flow open).

import { renderGateUnavailableHtml, renderLoginPageHtml } from './login-page';
import { EphemeralRateLimiter } from './rate-limit';
import { bytesToHex, jsonResponse, logEvent } from './security';

export interface QuizGateEnv {
  ACCESS_GATE?: string;
  QUIZ_GATE_PASSWORD?: string;
  QUIZ_SESSION_SECRET?: string;
}

export const MIN_SESSION_SECRET_LENGTH = 32;
export const MIN_PASSWORD_LENGTH = 4;
export const SESSION_TTL_SECONDS = 14 * 24 * 60 * 60; // 14 days
export const MAX_LOGIN_FAILED_ATTEMPTS = 8;
export const LOGIN_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

const PROD_COOKIE_NAME = '__Host-qz_session';
const DEV_COOKIE_NAME = 'qz_session';

const STUDENT_PUBLIC_PAGES = new Set(['/vao', '/vao/', '/join', '/join/']);
const TEACHER_STATIC_PAGES = new Set(['/', '/index.html', '/soan', '/soan/', '/offline', '/offline/']);
const TEACHER_HOST_ROOM_RE = /^\/phong\/\d{6}\/?$/;

const GATE_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const textEncoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return new Uint8Array(digest);
}

/**
 * Constant-time string comparison via fixed-size SHA-256 digests + byte XOR.
 * Eliminates length-oracle timing leaks in Workers & Node.js.
 */
export async function constantTimeEqual(candidate: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Bytes(candidate), sha256Bytes(expected)]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

async function hmacSha256Base64Url(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(message));
  return toBase64Url(new Uint8Array(sig));
}

async function passwordFingerprint(password: string): Promise<string> {
  const hash = await sha256Bytes(password);
  return toBase64Url(hash.subarray(0, 16));
}

/**
 * Fail-closed gate switch: active unless ACCESS_GATE is explicitly set to "off" or "false".
 */
export function isTeacherGateEnabled(env: QuizGateEnv): boolean {
  const raw = (env.ACCESS_GATE ?? 'teacher').trim().toLowerCase();
  return raw !== 'off' && raw !== 'false';
}

export function validateGateSecrets(env: QuizGateEnv): {
  ok: boolean;
  password: string;
  sessionSecret: string;
} {
  const password = (env.QUIZ_GATE_PASSWORD ?? '').trim();
  const sessionSecret = (env.QUIZ_SESSION_SECRET ?? '').trim();
  const ok =
    password.length >= MIN_PASSWORD_LENGTH &&
    sessionSecret.length >= MIN_SESSION_SECRET_LENGTH;
  return { ok, password, sessionSecret };
}

export async function createSessionToken(
  password: string,
  sessionSecret: string,
  nowMs = Date.now(),
  ttlSeconds = SESSION_TTL_SECONDS,
): Promise<string> {
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  const nonceBytes = new Uint8Array(12);
  crypto.getRandomValues(nonceBytes);
  const nonce = bytesToHex(nonceBytes);
  const fp = await passwordFingerprint(password);
  const sig = await hmacSha256Base64Url(sessionSecret, `quiz-gate-v1|${exp}|${nonce}|${fp}`);
  return `v1.${exp}.${nonce}.${sig}`;
}

export async function verifySessionToken(
  token: string | null | undefined,
  password: string,
  sessionSecret: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 4) return false;
  const [ver, expStr, nonce, sig] = parts;
  if (ver !== 'v1' || !expStr || !nonce || !sig) return false;
  if (!/^\d{9,12}$/.test(expStr)) return false;
  if (!/^[a-f0-9]{24}$/.test(nonce)) return false;
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(sig)) return false;

  const exp = Number(expStr);
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isFinite(exp) || exp <= nowSec) return false;
  if (exp > nowSec + 35 * 24 * 60 * 60) return false;

  const fp = await passwordFingerprint(password);
  const expectedSig = await hmacSha256Base64Url(
    sessionSecret,
    `quiz-gate-v1|${expStr}|${nonce}|${fp}`,
  );
  return constantTimeEqual(sig, expectedSig);
}

export function isLocalHttpRequest(url: URL): boolean {
  return (
    url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
  );
}

export function getCookieName(url: URL): string {
  return isLocalHttpRequest(url) ? DEV_COOKIE_NAME : PROD_COOKIE_NAME;
}

export function parseCookies(cookieHeader: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) map.set(k, v);
  }
  return map;
}

export function buildSetSessionCookie(
  url: URL,
  token: string,
  ttlSeconds = SESSION_TTL_SECONDS,
): string {
  const name = getCookieName(url);
  const secureFlag = isLocalHttpRequest(url) ? '' : '; Secure';
  return `${name}=${token}; Path=/; Max-Age=${ttlSeconds}; HttpOnly; SameSite=Lax${secureFlag}`;
}

export function buildClearSessionCookie(url: URL): string {
  const name = getCookieName(url);
  const secureFlag = isLocalHttpRequest(url) ? '' : '; Secure';
  return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secureFlag}`;
}

/**
 * Strictly sanitizes post-login redirect paths to prevent Open Redirect attacks.
 */
export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/';
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 240) return '/';
  if (!trimmed.startsWith('/')) return '/';
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '/';
  if (/[\r\n\t]/.test(trimmed)) return '/';
  if (trimmed === '/login' || trimmed.startsWith('/login?') || trimmed.startsWith('/auth/')) {
    return '/';
  }
  return trimmed;
}

/**
 * CSRF protection for state-changing POST endpoints (/auth/login, /auth/logout).
 * Accepts matching Origin, matching Referer, or Fetch Metadata Sec-Fetch-Site: same-origin.
 */
export function isSameOriginPost(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  if (origin && origin !== 'null') {
    return origin === url.origin;
  }
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      return new URL(referer).origin === url.origin;
    } catch {
      return false;
    }
  }
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (secFetchSite === 'same-origin') {
    return true;
  }
  return false;
}

export function isStudentPublicPagePath(pathname: string): boolean {
  return STUDENT_PUBLIC_PAGES.has(pathname);
}

export function isTeacherProtectedPagePath(pathname: string): boolean {
  return TEACHER_STATIC_PAGES.has(pathname) || TEACHER_HOST_ROOM_RE.test(pathname);
}

export function isGateAuthPath(pathname: string): boolean {
  return (
    pathname === '/login' ||
    pathname === '/login/' ||
    pathname === '/auth/login' ||
    pathname === '/auth/logout'
  );
}

export function buildGateHeaders(url: URL, contentType?: string, extra?: Record<string, string>): Headers {
  const h = new Headers();
  if (contentType) h.set('Content-Type', contentType);
  h.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  // Keep same-origin Referrer-Policy on login/auth pages so Chromium form POST includes Origin/Referer cleanly
  h.set('Referrer-Policy', 'same-origin');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  h.set('Content-Security-Policy', GATE_PAGE_CSP);
  h.set('Cache-Control', 'private, no-store');
  if (!isLocalHttpRequest(url)) {
    h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      h.set(k, v);
    }
  }
  return h;
}

function gateHtmlResponse(
  url: URL,
  html: string,
  status: number,
  method = 'GET',
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(method === 'HEAD' ? null : html, {
    status,
    headers: buildGateHeaders(url, 'text/html; charset=utf-8', extraHeaders),
  });
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'local';
}

export interface TeacherGateStatus {
  gateEnabled: boolean;
  secretsOk: boolean;
  authenticated: boolean;
}

export async function getTeacherGateStatus(
  request: Request,
  env: QuizGateEnv,
  nowMs = Date.now(),
): Promise<TeacherGateStatus> {
  if (!isTeacherGateEnabled(env)) {
    return { gateEnabled: false, secretsOk: true, authenticated: true };
  }
  const secrets = validateGateSecrets(env);
  if (!secrets.ok) {
    return { gateEnabled: true, secretsOk: false, authenticated: false };
  }
  const url = new URL(request.url);
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies.get(getCookieName(url));
  const authenticated = await verifySessionToken(
    token,
    secrets.password,
    secrets.sessionSecret,
    nowMs,
  );
  return { gateEnabled: true, secretsOk: true, authenticated };
}

/**
 * Guards teacher-only API endpoints (POST /api/rooms, POST /api/rooms/:pin/close).
 * Returns null when authorized (or gate disabled), or a fail-closed 503/401 JSON Response.
 */
export async function guardTeacherApiRequest(
  request: Request,
  env: QuizGateEnv,
  nowMs = Date.now(),
): Promise<Response | null> {
  const status = await getTeacherGateStatus(request, env, nowMs);
  if (!status.gateEnabled) return null;
  if (!status.secretsOk) {
    return jsonResponse(
      {
        code: 'gate_not_configured',
        message: 'Khu vực giáo viên đang bật khóa tạm thời nhưng chưa cấu hình đủ Secret trên máy chủ.',
      },
      503,
      true,
    );
  }
  if (!status.authenticated) {
    return jsonResponse(
      {
        code: 'teacher_auth_required',
        message: 'Phiên đăng nhập giáo viên đã hết hạn hoặc chưa mở khóa. Vui lòng đăng nhập lại.',
      },
      401,
      true,
    );
  }
  return null;
}

/**
 * Guards teacher-only page routes (/, /index.html, /soan, /offline, /phong/:pin).
 * Leaves student routes (/vao, /join) and unknown routes untouched.
 */
export async function guardTeacherPageRequest(
  request: Request,
  env: QuizGateEnv,
  nowMs = Date.now(),
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!isTeacherGateEnabled(env) || !isTeacherProtectedPagePath(url.pathname)) {
    return null;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: buildGateHeaders(url, 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' }),
    });
  }
  const status = await getTeacherGateStatus(request, env, nowMs);
  if (!status.secretsOk) {
    return gateHtmlResponse(url, renderGateUnavailableHtml(), 503, request.method);
  }
  if (!status.authenticated) {
    const rawPath = url.pathname === '/index.html' ? '/' : url.pathname;
    const targetNext = sanitizeNextPath(rawPath + (url.search || ''));
    const loginUrl =
      targetNext === '/' ? '/login' : `/login?next=${encodeURIComponent(targetNext)}`;
    return new Response(null, {
      status: 302,
      headers: buildGateHeaders(url, undefined, { Location: loginUrl }),
    });
  }
  return null;
}

/**
 * Handles /login, /auth/login, and /auth/logout requests.
 */
export async function handleGateAuthRequest(
  request: Request,
  env: QuizGateEnv,
  loginFailLimiter: EphemeralRateLimiter,
  opts: { nowMs?: number; failDelayMs?: number } = {},
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const nowMs = opts.nowMs ?? Date.now();
  const failDelayMs = opts.failDelayMs ?? 300;
  const gateEnabled = isTeacherGateEnabled(env);

  // Logout works regardless of secret state so a browser can always clear a stale cookie
  if (pathname === '/auth/logout') {
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: buildGateHeaders(url, 'text/plain; charset=utf-8', { Allow: 'POST' }),
      });
    }
    if (!isSameOriginPost(request, url)) {
      return new Response('Forbidden', {
        status: 403,
        headers: buildGateHeaders(url, 'text/plain; charset=utf-8'),
      });
    }
    const target = gateEnabled ? '/login?logged_out=1' : '/';
    return new Response(null, {
      status: 303,
      headers: buildGateHeaders(url, undefined, {
        Location: target,
        'Set-Cookie': buildClearSessionCookie(url),
      }),
    });
  }

  // When gate is disabled (ACCESS_GATE=off), redirect cleanly to `/`
  if (!gateEnabled) {
    return new Response(null, {
      status: request.method === 'POST' ? 303 : 302,
      headers: buildGateHeaders(url, undefined, { Location: '/' }),
    });
  }

  // Fail-closed if required secrets are missing or weak
  const secrets = validateGateSecrets(env);
  if (!secrets.ok) {
    return gateHtmlResponse(url, renderGateUnavailableHtml(), 503, request.method);
  }

  if (pathname === '/login' || pathname === '/login/') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: buildGateHeaders(url, 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' }),
      });
    }
    const nextPath = sanitizeNextPath(url.searchParams.get('next'));
    const cookies = parseCookies(request.headers.get('cookie'));
    const token = cookies.get(getCookieName(url));
    const alreadyAuthed = await verifySessionToken(
      token,
      secrets.password,
      secrets.sessionSecret,
      nowMs,
    );
    if (alreadyAuthed) {
      return new Response(null, {
        status: 302,
        headers: buildGateHeaders(url, undefined, { Location: nextPath }),
      });
    }
    const loggedOut = url.searchParams.get('logged_out') === '1';
    return gateHtmlResponse(
      url,
      renderLoginPageHtml({ nextPath, loggedOut }),
      200,
      request.method,
    );
  }

  // Route: POST /auth/login
  if (pathname === '/auth/login') {
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: buildGateHeaders(url, 'text/plain; charset=utf-8', { Allow: 'POST' }),
      });
    }
    if (!isSameOriginPost(request, url)) {
      return gateHtmlResponse(
        url,
        renderLoginPageHtml({
          nextPath: '/',
          errorMessage: 'Yêu cầu đăng nhập không hợp lệ (khác nguồn gốc). Vui lòng tải lại trang và thử lại.',
        }),
        403,
      );
    }

    const clientIp = getClientIp(request);
    const limit = await loginFailLimiter.peek(clientIp, nowMs);
    if (!limit.allowed) {
      return gateHtmlResponse(
        url,
        renderLoginPageHtml({
          nextPath: '/',
          errorMessage: `Bạn đã nhập sai nhiều lần. Vui lòng thử lại sau ${Math.max(1, Math.ceil(limit.retryAfterSec / 60))} phút.`,
        }),
        429,
        'POST',
        { 'Retry-After': String(limit.retryAfterSec) },
      );
    }

    let providedPassword = '';
    let nextPath = '/';
    try {
      const form = await request.formData();
      providedPassword = String(form.get('password') ?? '').trim();
      nextPath = sanitizeNextPath(String(form.get('next') ?? '/'));
    } catch {
      return gateHtmlResponse(
        url,
        renderLoginPageHtml({
          nextPath: '/',
          errorMessage: 'Không đọc được dữ liệu biểu mẫu đăng nhập.',
        }),
        400,
      );
    }

    const valid =
      providedPassword.length > 0 &&
      (await constantTimeEqual(providedPassword, secrets.password));

    if (!valid) {
      await loginFailLimiter.record(clientIp, nowMs);
      logEvent('teacher_gate_login_failed', { reason: 'bad_password' });
      if (failDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, failDelayMs));
      }
      return gateHtmlResponse(
        url,
        renderLoginPageHtml({
          nextPath,
          errorMessage: 'Mật khẩu giáo viên chưa chính xác. Vui lòng kiểm tra lại.',
        }),
        401,
      );
    }

    await loginFailLimiter.clear(clientIp);
    const sessionToken = await createSessionToken(secrets.password, secrets.sessionSecret, nowMs);
    logEvent('teacher_gate_login_ok');
    return new Response(null, {
      status: 303,
      headers: buildGateHeaders(url, undefined, {
        Location: nextPath,
        'Set-Cookie': buildSetSessionCookie(url, sessionToken),
      }),
    });
  }

  return new Response('Not Found', {
    status: 404,
    headers: buildGateHeaders(url, 'text/plain; charset=utf-8'),
  });
}
