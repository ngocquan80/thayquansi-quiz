// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import appRaw from '../src/client/App.tsx?raw';
import playerRaw from '../src/client/views/PlayerLiveView.tsx?raw';
import viteConfigRaw from '../vite.config.ts?raw';
import workerIndexRaw from '../src/worker/index.ts?raw';
import wranglerRaw from '../wrangler.jsonc?raw';
import {
  LOGIN_RATE_LIMIT_WINDOW_MS,
  MAX_LOGIN_FAILED_ATTEMPTS,
  SESSION_TTL_SECONDS,
  buildClearSessionCookie,
  buildSetSessionCookie,
  constantTimeEqual,
  createSessionToken,
  getCookieName,
  getTeacherGateStatus,
  guardTeacherApiRequest,
  guardTeacherPageRequest,
  handleGateAuthRequest,
  isGateAuthPath,
  isSameOriginPost,
  isStudentPublicPagePath,
  isTeacherGateEnabled,
  isTeacherProtectedPagePath,
  parseCookies,
  sanitizeNextPath,
  validateGateSecrets,
  verifySessionToken,
  type QuizGateEnv,
} from '../src/worker/gate';
import { EphemeralRateLimiter } from '../src/worker/rate-limit';

const TEST_ENV_ON: QuizGateEnv = {
  ACCESS_GATE: 'teacher',
  QUIZ_GATE_PASSWORD: 'gv-test-pass-2026',
  QUIZ_SESSION_SECRET: 'super-secret-signing-key-with-more-than-32-chars',
};

const TEST_ENV_OFF: QuizGateEnv = {
  ACCESS_GATE: 'off',
};

const TEST_ENV_MISSING: QuizGateEnv = {
  ACCESS_GATE: 'teacher',
  QUIZ_GATE_PASSWORD: 'short',
  QUIZ_SESSION_SECRET: 'too-short-secret',
};

function makeLoginPost(
  origin: string,
  formFields: Record<string, string>,
  headers: Record<string, string> = {},
): Request {
  const form = new URLSearchParams(formFields);
  return new Request(`${origin}/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      origin,
      'cf-connecting-ip': '203.0.113.42',
      ...headers,
    },
    body: form.toString(),
  });
}

describe('Teacher-only password gate (quiz.thayquansi.id.vn)', () => {
  it('enables gate fail-closed by default and disables only on ACCESS_GATE=off/false', () => {
    expect(isTeacherGateEnabled({})).toBe(true);
    expect(isTeacherGateEnabled({ ACCESS_GATE: 'teacher' })).toBe(true);
    expect(isTeacherGateEnabled({ ACCESS_GATE: 'on' })).toBe(true);
    expect(isTeacherGateEnabled({ ACCESS_GATE: 'true' })).toBe(true);
    expect(isTeacherGateEnabled({ ACCESS_GATE: 'typo' })).toBe(true);
    expect(isTeacherGateEnabled({ ACCESS_GATE: 'off' })).toBe(false);
    expect(isTeacherGateEnabled({ ACCESS_GATE: 'OFF' })).toBe(false);
    expect(isTeacherGateEnabled({ ACCESS_GATE: 'false' })).toBe(false);
    expect(wranglerRaw).toContain('"ACCESS_GATE": "teacher"');
  });

  it('validates secret length requirements strictly', () => {
    expect(validateGateSecrets({}).ok).toBe(false);
    expect(
      validateGateSecrets({
        QUIZ_GATE_PASSWORD: 'abc',
        QUIZ_SESSION_SECRET: 'a'.repeat(32),
      }).ok,
    ).toBe(false);
    expect(
      validateGateSecrets({
        QUIZ_GATE_PASSWORD: 'abcd',
        QUIZ_SESSION_SECRET: 'a'.repeat(31),
      }).ok,
    ).toBe(false);
    expect(validateGateSecrets(TEST_ENV_ON).ok).toBe(true);
  });

  it('issues 14-day HMAC session tokens and invalidates them on tamper, expiry, or password rotation', async () => {
    const now = 1_790_000_000_000;
    const token = await createSessionToken(
      TEST_ENV_ON.QUIZ_GATE_PASSWORD!,
      TEST_ENV_ON.QUIZ_SESSION_SECRET!,
      now,
    );

    expect(
      await verifySessionToken(
        token,
        TEST_ENV_ON.QUIZ_GATE_PASSWORD!,
        TEST_ENV_ON.QUIZ_SESSION_SECRET!,
        now + 1000,
      ),
    ).toBe(true);

    // Valid right before 14 days, expired right after 14 days
    expect(
      await verifySessionToken(
        token,
        TEST_ENV_ON.QUIZ_GATE_PASSWORD!,
        TEST_ENV_ON.QUIZ_SESSION_SECRET!,
        now + (SESSION_TTL_SECONDS - 5) * 1000,
      ),
    ).toBe(true);
    expect(
      await verifySessionToken(
        token,
        TEST_ENV_ON.QUIZ_GATE_PASSWORD!,
        TEST_ENV_ON.QUIZ_SESSION_SECRET!,
        now + (SESSION_TTL_SECONDS + 5) * 1000,
      ),
    ).toBe(false);

    // Tampered signature rejected
    const tampered = `${token.slice(0, -2)}aa`;
    expect(
      await verifySessionToken(
        tampered,
        TEST_ENV_ON.QUIZ_GATE_PASSWORD!,
        TEST_ENV_ON.QUIZ_SESSION_SECRET!,
        now + 1000,
      ),
    ).toBe(false);

    // Rotating password or secret immediately invalidates existing tokens
    expect(
      await verifySessionToken(
        token,
        'new-password-2026',
        TEST_ENV_ON.QUIZ_SESSION_SECRET!,
        now + 1000,
      ),
    ).toBe(false);
    expect(
      await verifySessionToken(
        token,
        TEST_ENV_ON.QUIZ_GATE_PASSWORD!,
        'different-secret-key-that-is-also-over-32-chars',
        now + 1000,
      ),
    ).toBe(false);

    expect(await constantTimeEqual('same-value', 'same-value')).toBe(true);
    expect(await constantTimeEqual('same-value', 'different-length')).toBe(false);
  });

  it('uses isolated __Host-qz_session cookie on HTTPS and qz_session on local HTTP', () => {
    const prodUrl = new URL('https://quiz.thayquansi.id.vn/auth/login');
    const devUrl = new URL('http://127.0.0.1:8787/auth/login');

    expect(getCookieName(prodUrl)).toBe('__Host-qz_session');
    expect(getCookieName(devUrl)).toBe('qz_session');

    const prodSet = buildSetSessionCookie(prodUrl, 'tok');
    expect(prodSet).toContain('__Host-qz_session=tok; Path=/; Max-Age=1209600; HttpOnly; SameSite=Lax; Secure');
    const devSet = buildSetSessionCookie(devUrl, 'tok');
    expect(devSet).toBe('qz_session=tok; Path=/; Max-Age=1209600; HttpOnly; SameSite=Lax');

    expect(buildClearSessionCookie(prodUrl)).toContain('__Host-qz_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure');
    expect(parseCookies('foo=1; __Host-qz_session=abc.def; bar=2').get('__Host-qz_session')).toBe('abc.def');
  });

  it('prevents Open Redirect via sanitizeNextPath', () => {
    expect(sanitizeNextPath('/')).toBe('/');
    expect(sanitizeNextPath('/soan')).toBe('/soan');
    expect(sanitizeNextPath('/offline')).toBe('/offline');
    expect(sanitizeNextPath('/phong/482910')).toBe('/phong/482910');
    expect(sanitizeNextPath('//evil.example/steal')).toBe('/');
    expect(sanitizeNextPath('/\\evil.example')).toBe('/');
    expect(sanitizeNextPath('https://evil.example')).toBe('/');
    expect(sanitizeNextPath('/login?next=/')).toBe('/');
    expect(sanitizeNextPath('/auth/logout')).toBe('/');
    expect(sanitizeNextPath('/soan\r\nSet-Cookie: x=1')).toBe('/');
    expect(sanitizeNextPath(`/${'a'.repeat(250)}`)).toBe('/');
  });

  it('validates same-origin POST via Origin, Referer, or Chromium Sec-Fetch-Site fallback', () => {
    const url = new URL('https://quiz.thayquansi.id.vn/auth/login');

    expect(
      isSameOriginPost(
        new Request(url, { method: 'POST', headers: { origin: 'https://quiz.thayquansi.id.vn' } }),
        url,
      ),
    ).toBe(true);
    expect(
      isSameOriginPost(
        new Request(url, { method: 'POST', headers: { origin: 'https://evil.example' } }),
        url,
      ),
    ).toBe(false);
    expect(
      isSameOriginPost(
        new Request(url, {
          method: 'POST',
          headers: { origin: 'null', referer: 'https://quiz.thayquansi.id.vn/login' },
        }),
        url,
      ),
    ).toBe(true);
    expect(
      isSameOriginPost(
        new Request(url, {
          method: 'POST',
          headers: { origin: 'null', 'sec-fetch-site': 'same-origin' },
        }),
        url,
      ),
    ).toBe(true);
    expect(
      isSameOriginPost(
        new Request(url, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }),
        url,
      ),
    ).toBe(false);
    expect(isSameOriginPost(new Request(url, { method: 'POST' }), url)).toBe(false);
  });

  it('separates teacher-protected pages from public student /vao and /join routes', () => {
    for (const p of ['/', '/index.html', '/soan', '/soan/', '/offline', '/offline/', '/phong/482910']) {
      expect(isTeacherProtectedPagePath(p), p).toBe(true);
      expect(isStudentPublicPagePath(p), p).toBe(false);
    }
    for (const p of ['/vao', '/vao/', '/join', '/join/']) {
      expect(isStudentPublicPagePath(p), p).toBe(true);
      expect(isTeacherProtectedPagePath(p), p).toBe(false);
    }
    for (const p of ['/khong-ton-tai', '/wp-admin', '/phong/abc', '/api/rooms/482910']) {
      expect(isTeacherProtectedPagePath(p), p).toBe(false);
      expect(isStudentPublicPagePath(p), p).toBe(false);
    }
    expect(isGateAuthPath('/login')).toBe(true);
    expect(isGateAuthPath('/auth/login')).toBe(true);
    expect(isGateAuthPath('/auth/logout')).toBe(true);
  });

  it('fails closed with 503 when secrets are missing or weak, while leaving /vao open', async () => {
    const limiter = new EphemeralRateLimiter(MAX_LOGIN_FAILED_ATTEMPTS, LOGIN_RATE_LIMIT_WINDOW_MS);

    const rootRes = await guardTeacherPageRequest(
      new Request('https://quiz.thayquansi.id.vn/'),
      TEST_ENV_MISSING,
    );
    expect(rootRes?.status).toBe(503);
    expect(rootRes?.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
    expect(rootRes?.headers.get('Cache-Control')).toBe('private, no-store');

    const loginRes = await handleGateAuthRequest(
      new Request('https://quiz.thayquansi.id.vn/login'),
      TEST_ENV_MISSING,
      limiter,
    );
    expect(loginRes.status).toBe(503);

    const apiRes = await guardTeacherApiRequest(
      new Request('https://quiz.thayquansi.id.vn/api/rooms', { method: 'POST' }),
      TEST_ENV_MISSING,
    );
    expect(apiRes?.status).toBe(503);

    // Student /vao route is NOT blocked by guardTeacherPageRequest
    const studentRes = await guardTeacherPageRequest(
      new Request('https://quiz.thayquansi.id.vn/vao?pin=482910'),
      TEST_ENV_MISSING,
    );
    expect(studentRes).toBeNull();
  });

  it('redirects unauthenticated teachers to /login, blocks teacher APIs with 401, and leaves student /vao open', async () => {
    const rootRedirect = await guardTeacherPageRequest(
      new Request('https://quiz.thayquansi.id.vn/'),
      TEST_ENV_ON,
    );
    expect(rootRedirect?.status).toBe(302);
    expect(rootRedirect?.headers.get('Location')).toBe('/login');

    const editorRedirect = await guardTeacherPageRequest(
      new Request('https://quiz.thayquansi.id.vn/soan'),
      TEST_ENV_ON,
    );
    expect(editorRedirect?.status).toBe(302);
    expect(editorRedirect?.headers.get('Location')).toBe('/login?next=%2Fsoan');

    const studentOpen = await guardTeacherPageRequest(
      new Request('https://quiz.thayquansi.id.vn/vao?pin=482910'),
      TEST_ENV_ON,
    );
    expect(studentOpen).toBeNull();

    const apiBlocked = await guardTeacherApiRequest(
      new Request('https://quiz.thayquansi.id.vn/api/rooms', { method: 'POST' }),
      TEST_ENV_ON,
    );
    expect(apiBlocked?.status).toBe(401);
    const body = (await apiBlocked!.json()) as { code: string };
    expect(body.code).toBe('teacher_auth_required');

    const status = await getTeacherGateStatus(
      new Request('https://quiz.thayquansi.id.vn/api/config'),
      TEST_ENV_ON,
    );
    expect(status).toEqual({ gateEnabled: true, secretsOk: true, authenticated: false });
  });

  it('supports login, rate-limiting (8 fails -> 429), authenticated access, and logout cleanly', async () => {
    const limiter = new EphemeralRateLimiter(MAX_LOGIN_FAILED_ATTEMPTS, LOGIN_RATE_LIMIT_WINDOW_MS);
    const origin = 'https://quiz.thayquansi.id.vn';

    // GET /login renders teacher password form + student PIN entry box + same-origin Referrer-Policy
    const loginPage = await handleGateAuthRequest(new Request(`${origin}/login`), TEST_ENV_ON, limiter);
    expect(loginPage.status).toBe(200);
    expect(loginPage.headers.get('Referrer-Policy')).toBe('same-origin');
    expect(loginPage.headers.get('X-Robots-Tag')).toBe('noindex, nofollow, noarchive');
    const loginHtml = await loginPage.text();
    expect(loginHtml).toContain('action="/auth/login"');
    expect(loginHtml).toContain('action="/vao"');
    expect(loginHtml).not.toContain('luutru.thayquansi.id.vn');
    expect(loginHtml).not.toContain('game.thayquansi.id.vn');

    // Cross-origin POST rejected with 403
    const csrfRes = await handleGateAuthRequest(
      makeLoginPost(origin, { password: TEST_ENV_ON.QUIZ_GATE_PASSWORD! }, { origin: 'https://evil.example' }),
      TEST_ENV_ON,
      limiter,
      { failDelayMs: 0 },
    );
    expect(csrfRes.status).toBe(403);

    // 8 wrong passwords -> 401, 9th attempt -> 429 with Retry-After
    for (let i = 0; i < MAX_LOGIN_FAILED_ATTEMPTS; i += 1) {
      const failRes = await handleGateAuthRequest(
        makeLoginPost(origin, { password: 'wrong-password', next: '/soan' }),
        TEST_ENV_ON,
        limiter,
        { failDelayMs: 0 },
      );
      expect(failRes.status).toBe(401);
    }
    const rateLimitedRes = await handleGateAuthRequest(
      makeLoginPost(origin, { password: TEST_ENV_ON.QUIZ_GATE_PASSWORD! }),
      TEST_ENV_ON,
      limiter,
      { failDelayMs: 0 },
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(Number(rateLimitedRes.headers.get('Retry-After'))).toBeGreaterThan(0);

    // Valid password from a fresh IP succeeds with 303 + __Host-qz_session cookie
    const okRes = await handleGateAuthRequest(
      makeLoginPost(
        origin,
        { password: TEST_ENV_ON.QUIZ_GATE_PASSWORD!, next: '/soan' },
        { 'cf-connecting-ip': '203.0.113.99' },
      ),
      TEST_ENV_ON,
      limiter,
      { failDelayMs: 0 },
    );
    expect(okRes.status).toBe(303);
    expect(okRes.headers.get('Location')).toBe('/soan');
    const setCookie = okRes.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('__Host-qz_session=v1.');
    expect(setCookie).toContain('HttpOnly; SameSite=Lax; Secure');
    const cookiePair = setCookie.split(';')[0]!;

    // Authenticated teacher passes page guard, API guard, and /login redirects to `/`
    expect(
      await guardTeacherPageRequest(
        new Request(`${origin}/soan`, { headers: { cookie: cookiePair } }),
        TEST_ENV_ON,
      ),
    ).toBeNull();
    expect(
      await guardTeacherApiRequest(
        new Request(`${origin}/api/rooms`, { method: 'POST', headers: { cookie: cookiePair } }),
        TEST_ENV_ON,
      ),
    ).toBeNull();
    const alreadyAuthedLogin = await handleGateAuthRequest(
      new Request(`${origin}/login?next=%2Foffline`, { headers: { cookie: cookiePair } }),
      TEST_ENV_ON,
      limiter,
    );
    expect(alreadyAuthedLogin.status).toBe(302);
    expect(alreadyAuthedLogin.headers.get('Location')).toBe('/offline');

    // Logout clears cookie and redirects to /login?logged_out=1
    const logoutRes = await handleGateAuthRequest(
      new Request(`${origin}/auth/logout`, {
        method: 'POST',
        headers: { 'sec-fetch-site': 'same-origin', cookie: cookiePair },
      }),
      TEST_ENV_ON,
      limiter,
    );
    expect(logoutRes.status).toBe(303);
    expect(logoutRes.headers.get('Location')).toBe('/login?logged_out=1');
    expect(logoutRes.headers.get('Set-Cookie')).toContain('__Host-qz_session=; Path=/; Max-Age=0');
  });

  it('opens cleanly when ACCESS_GATE=off without requiring secrets', async () => {
    const limiter = new EphemeralRateLimiter(MAX_LOGIN_FAILED_ATTEMPTS, LOGIN_RATE_LIMIT_WINDOW_MS);
    expect(
      await guardTeacherPageRequest(new Request('https://quiz.thayquansi.id.vn/'), TEST_ENV_OFF),
    ).toBeNull();
    expect(
      await guardTeacherApiRequest(
        new Request('https://quiz.thayquansi.id.vn/api/rooms', { method: 'POST' }),
        TEST_ENV_OFF,
      ),
    ).toBeNull();
    expect(
      await getTeacherGateStatus(new Request('https://quiz.thayquansi.id.vn/api/config'), TEST_ENV_OFF),
    ).toEqual({ gateEnabled: false, secretsOk: true, authenticated: true });

    const loginOff = await handleGateAuthRequest(
      new Request('https://quiz.thayquansi.id.vn/login'),
      TEST_ENV_OFF,
      limiter,
    );
    expect(loginOff.status).toBe(302);
    expect(loginOff.headers.get('Location')).toBe('/');
  });

  it('preserves client-side student isolation, Worker wiring, and Service Worker redirect safety', () => {
    // Worker wires gate on teacher APIs & pages, leaving student join/status/ws open
    expect(workerIndexRaw).toContain('guardTeacherApiRequest(request, env)');
    expect(workerIndexRaw).toContain('guardTeacherPageRequest(request, env)');
    expect(workerIndexRaw).toContain('handleGateAuthRequest(request, env, loginFailLimiter)');

    // Client prevents unauthenticated students on /vao from jumping into teacher SPA views
    expect(appRaw).toContain('teacherLocked && route.screen !== \'player\'');
    expect(appRaw).toContain('Khóa / Đăng xuất');
    expect(playerRaw).toContain('← Đăng nhập Giáo viên');

    // Service Worker excludes /login & /auth/ and never caches redirected '/' responses
    expect(viteConfigRaw).toContain("p === '/login'");
    expect(viteConfigRaw).toContain("p.startsWith('/auth/')");
    expect(viteConfigRaw).toContain("redirect: 'manual'");
    expect(viteConfigRaw).toContain('!res.redirected');
  });
});
