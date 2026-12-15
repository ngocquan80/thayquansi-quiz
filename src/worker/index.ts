// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { LIMITS, type AppPublicConfig } from '../shared/types';
import { validateQuizDeckForLive } from '../shared/validation';
import { EphemeralRateLimiter } from './rate-limit';
import { QuizRoomDO } from './room-do';
import {
  PayloadTooLargeError,
  buildSecurityHeaders,
  checkSameOrigin,
  generateRoomPin,
  isValidPin,
  jsonResponse,
  logEvent,
  readBoundedJson,
} from './security';
import { handleSeoOrSpaRequest } from './seo';
import { isLocalHostname, verifyTurnstile } from './turnstile';

export { QuizRoomDO };

const createRoomLimiter = new EphemeralRateLimiter(20, 10 * 60 * 1000, 512);
// 200 joins / 5 min / IP so up to ~3 classrooms (60 HS each) behind one school NAT Wi-Fi can join smoothly
const joinRoomLimiter = new EphemeralRateLimiter(200, 5 * 60 * 1000, 1024);
// Anti-enumeration limiter for PIN lookup & WebSocket connect (still school-NAT friendly)
const statusLookupLimiter = new EphemeralRateLimiter(120, 5 * 60 * 1000, 1024);
const wsConnectLimiter = new EphemeralRateLimiter(250, 5 * 60 * 1000, 1024);

// API & WebSocket routes are permanently non-indexable even after Phase 2 opens `/`
const LOCKED_SUBROUTE_NOINDEX = true;

function isNoindex(env: Env): boolean {
  return env.ROBOTS_NOINDEX !== 'false';
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const noindex = isNoindex(env);

    // Health probe
    if (url.pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, service: 'thayquansi-quiz' }, 200, LOCKED_SUBROUTE_NOINDEX);
    }

    // Public client configuration (zero secrets)
    if (url.pathname === '/api/config' && request.method === 'GET') {
      const localBypassActive =
        env.APP_ENV === 'local' &&
        env.TURNSTILE_DEV_BYPASS === 'true' &&
        isLocalHostname(url.hostname);
      const cfg: AppPublicConfig = {
        turnstileSiteKey: (env.TURNSTILE_SITE_KEY ?? '').trim(),
        turnstileRequired: !localBypassActive,
        sourceRepoUrl: env.SOURCE_REPO_URL || 'https://github.com/ngocquan80/thayquansi-quiz',
        robotsNoindex: noindex,
        maxPlayersPerRoom: LIMITS.MAX_PLAYERS_PER_ROOM,
        roomIdleTtlMinutes: Math.round(LIMITS.ROOM_IDLE_TTL_MS / 60_000),
      };
      return jsonResponse(cfg, 200, LOCKED_SUBROUTE_NOINDEX);
    }

    // Create Live Room (Host) — protected by same-origin + IP burst limiter + Turnstile
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      if (!checkSameOrigin(request)) {
        return jsonResponse(
          { code: 'bad_origin', message: 'Nguồn yêu cầu không hợp lệ.' },
          403,
          LOCKED_SUBROUTE_NOINDEX,
        );
      }

      const clientIp = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const rl = await createRoomLimiter.allow(clientIp);
      if (!rl.allowed) {
        return jsonResponse(
          {
            code: 'rate_limited',
            message: `Bạn vừa tạo nhiều phòng liên tiếp. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
          },
          429,
          LOCKED_SUBROUTE_NOINDEX,
          { 'Retry-After': String(rl.retryAfterSec) },
        );
      }

      let body: unknown;
      try {
        body = await readBoundedJson(request, LIMITS.MAX_CREATE_BODY_BYTES);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          return jsonResponse({ code: 'payload_too_large', message: err.message }, 413, LOCKED_SUBROUTE_NOINDEX);
        }
        return jsonResponse(
          { code: 'invalid_json', message: 'Dữ liệu gửi lên không đúng JSON.' },
          400,
          LOCKED_SUBROUTE_NOINDEX,
        );
      }

      const bodyObj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
      const turnstile = await verifyTurnstile({
        token: bodyObj.turnstileToken,
        secret: env.TURNSTILE_SECRET,
        remoteIp: request.headers.get('cf-connecting-ip'),
        expectedAction: 'create_room',
        expectedHostnamesRaw: env.TURNSTILE_HOSTNAMES,
        requestHostname: url.hostname,
        appEnv: env.APP_ENV,
        devBypass: env.TURNSTILE_DEV_BYPASS,
      });

      if (!turnstile.ok) {
        logEvent('create_room_turnstile_blocked', { code: turnstile.code });
        return jsonResponse({ code: turnstile.code, message: turnstile.message }, 403, LOCKED_SUBROUTE_NOINDEX);
      }

      const validated = validateQuizDeckForLive(bodyObj.deck ?? bodyObj);
      if (!validated.ok) {
        return jsonResponse({ code: 'invalid_deck', message: validated.message }, 400, LOCKED_SUBROUTE_NOINDEX);
      }

      for (let attempt = 0; attempt < 5; attempt++) {
        const pin = generateRoomPin();
        const stub = env.QUIZ_ROOM.getByName(`pin:${pin}`);
        const initRes = await stub.initRoom({
          pin,
          title: validated.payload.title,
          questions: validated.payload.questions,
          settings: validated.payload.settings,
        });
        if (initRes.ok) {
          return jsonResponse(
            {
              pin,
              hostToken: initRes.hostToken,
              expiresAt: initRes.expiresAt,
              totalMediaBytes: validated.totalMediaBytes,
            },
            201,
            LOCKED_SUBROUTE_NOINDEX,
          );
        }
      }

      return jsonResponse(
        { code: 'pin_exhausted', message: 'Chưa thể cấp mã phòng lúc này. Vui lòng thử lại.' },
        503,
        LOCKED_SUBROUTE_NOINDEX,
      );
    }

    // Room status lookup: GET /api/rooms/:pin
    const roomStatusMatch = /^\/api\/rooms\/(\d{6})$/.exec(url.pathname);
    if (roomStatusMatch && request.method === 'GET') {
      const clientIp = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const rl = await statusLookupLimiter.allow(clientIp);
      if (!rl.allowed) {
        return jsonResponse(
          { code: 'rate_limited', message: 'Tra cứu mã phòng quá nhanh. Vui lòng thử lại sau giây lát.' },
          429,
          LOCKED_SUBROUTE_NOINDEX,
          { 'Retry-After': String(rl.retryAfterSec) },
        );
      }
      const pin = roomStatusMatch[1]!;
      if (!isValidPin(pin)) {
        return jsonResponse({ exists: false }, 400, LOCKED_SUBROUTE_NOINDEX);
      }
      const stub = env.QUIZ_ROOM.getByName(`pin:${pin}`);
      const status = await stub.getPublicStatus();
      return jsonResponse(status, status.exists ? 200 : 404, LOCKED_SUBROUTE_NOINDEX);
    }

    // Join room: POST /api/rooms/:pin/join (NO Turnstile asked from students!)
    const joinMatch = /^\/api\/rooms\/(\d{6})\/join$/.exec(url.pathname);
    if (joinMatch && request.method === 'POST') {
      if (!checkSameOrigin(request)) {
        return jsonResponse(
          { code: 'bad_origin', message: 'Nguồn yêu cầu không hợp lệ.' },
          403,
          LOCKED_SUBROUTE_NOINDEX,
        );
      }
      const pin = joinMatch[1]!;
      const clientIp = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const rl = await joinRoomLimiter.allow(clientIp);
      if (!rl.allowed) {
        return jsonResponse(
          { code: 'rate_limited', message: 'Thao tác quá nhanh. Vui lòng chờ vài giây rồi thử lại.' },
          429,
          LOCKED_SUBROUTE_NOINDEX,
          { 'Retry-After': String(rl.retryAfterSec) },
        );
      }

      let body: unknown;
      try {
        body = await readBoundedJson(request, 4096);
      } catch {
        return jsonResponse(
          { code: 'invalid_json', message: 'Dữ liệu tham gia không hợp lệ.' },
          400,
          LOCKED_SUBROUTE_NOINDEX,
        );
      }
      const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
      const stub = env.QUIZ_ROOM.getByName(`pin:${pin}`);
      const joinRes = await stub.joinPlayer({
        name: typeof b.name === 'string' ? b.name : '',
        reconnectPlayerId: typeof b.reconnectPlayerId === 'string' ? b.reconnectPlayerId : undefined,
        reconnectToken: typeof b.reconnectToken === 'string' ? b.reconnectToken : undefined,
      });
      if (!joinRes.ok) {
        const statusCode =
          joinRes.code === 'room_not_found'
            ? 404
            : joinRes.code === 'room_locked' || joinRes.code === 'room_full' || joinRes.code === 'room_finished'
              ? 409
              : 400;
        return jsonResponse(joinRes, statusCode, LOCKED_SUBROUTE_NOINDEX);
      }
      return jsonResponse(joinRes, 200, LOCKED_SUBROUTE_NOINDEX);
    }

    // WebSocket upgrade: GET /ws/:pin
    const wsMatch = /^\/ws\/(\d{6})$/.exec(url.pathname);
    if (wsMatch && request.method === 'GET') {
      if (!checkSameOrigin(request)) {
        return new Response('Forbidden origin', {
          status: 403,
          headers: buildSecurityHeaders(LOCKED_SUBROUTE_NOINDEX, false),
        });
      }
      const clientIp = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const rl = await wsConnectLimiter.allow(clientIp);
      if (!rl.allowed) {
        const headers = buildSecurityHeaders(LOCKED_SUBROUTE_NOINDEX, false);
        headers.set('Retry-After', String(rl.retryAfterSec));
        return new Response('Too many WebSocket connections', { status: 429, headers });
      }
      const pin = wsMatch[1]!;
      const stub = env.QUIZ_ROOM.getByName(`pin:${pin}`);
      return stub.fetch(request);
    }

    if (url.pathname.startsWith('/api/')) {
      return jsonResponse({ code: 'not_found', message: 'Không tìm thấy endpoint.' }, 404, LOCKED_SUBROUTE_NOINDEX);
    }

    if (url.pathname.startsWith('/ws/')) {
      return new Response('Không tìm thấy phòng WebSocket.', {
        status: 404,
        headers: buildSecurityHeaders(LOCKED_SUBROUTE_NOINDEX, false),
      });
    }

    return handleSeoOrSpaRequest(request, {
      robotsNoindex: noindex,
      // Request `/` on ASSETS so default auto-trailing-slash returns dist/index.html (200) rather than 307
      fetchRootHtml: (origin) => env.ASSETS.fetch(new Request(new URL('/', origin), { method: 'GET' })),
    });
  },
} satisfies ExportedHandler<Env>;
