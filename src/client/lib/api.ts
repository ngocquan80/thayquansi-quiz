// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import type { AppPublicConfig, QuizDeck, RoomSettings } from '../../shared/types';

export interface ApiError {
  status: number;
  code: string;
  message: string;
  quotaExceeded?: boolean;
}

export async function fetchPublicConfig(): Promise<AppPublicConfig> {
  try {
    const resp = await fetch('/api/config', { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as AppPublicConfig;
  } catch {
    return {
      turnstileSiteKey: '',
      turnstileRequired: true,
      sourceRepoUrl: 'https://github.com/ngocquan80/thayquansi-quiz',
      robotsNoindex: true,
      maxPlayersPerRoom: 60,
      roomIdleTtlMinutes: 120,
      roomMaxLifetimeMinutes: 240,
    };
  }
}

export async function createLiveRoom(
  deck: QuizDeck,
  settings: RoomSettings,
  turnstileToken: string,
  signal?: AbortSignal,
): Promise<{ pin: string; hostToken: string; expiresAt: number }> {
  const resp = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      turnstileToken,
      deck: {
        title: deck.title,
        questions: deck.questions,
        settings,
      },
    }),
  });
  let validJson = false;
  let data: {
    pin?: string;
    hostToken?: string;
    expiresAt?: number;
    code?: string;
    message?: string;
  } = {};
  try {
    const parsed: unknown = await resp.json();
    if (parsed && typeof parsed === 'object') {
      validJson = true;
      data = parsed as typeof data;
    }
  } catch {
    validJson = false;
  }
  if (!resp.ok || !data.pin || !data.hostToken) {
    const isWafChallenge = resp.status === 403 && Boolean(resp.headers.get('cf-mitigated'));
    const isQuotaOrEdgeLimit = resp.status === 429 && data.code !== 'rate_limited';
    const err: ApiError = {
      status: resp.status,
      code:
        data.code ??
        (isWafChallenge ? 'waf_challenge' : isQuotaOrEdgeLimit ? 'quota_exceeded' : 'create_failed'),
      message: isWafChallenge
        ? 'Trình duyệt hoặc mạng hiện tại bị bộ lọc bảo vệ tạm chặn. Thầy/cô hãy tải lại trang bằng Chrome/Safari hoặc dùng Chiếu lớp ngoại tuyến.'
        : isQuotaOrEdgeLimit
          ? validJson && data.message
            ? data.message
            : 'Hệ thống đang tạm giới hạn lưu lượng hoặc đã chạm hạn mức phòng Live miễn phí trong ngày (đặt lại lúc 07:00 sáng mai giờ VN). Thầy/cô có thể đợi vài giây thử lại hoặc chuyển ngay sang Chiếu lớp ngoại tuyến!'
          : (data.message ?? 'Không thể mở phòng Live lúc này. Vui lòng thử lại hoặc dùng Chiếu lớp ngoại tuyến.'),
      quotaExceeded: isQuotaOrEdgeLimit || resp.status === 503,
    };
    throw err;
  }
  return { pin: data.pin, hostToken: data.hostToken, expiresAt: data.expiresAt ?? Date.now() + 7_200_000 };
}

export interface RoomStatusResponse {
  exists: boolean;
  title?: string;
  phase?: string;
  locked?: boolean;
  playerCount?: number;
  maxPlayers?: number;
  askStudentCode?: boolean;
  rateLimited?: boolean;
  retryAfterSec?: number;
  networkError?: boolean;
  message?: string;
}

export async function getRoomStatus(pin: string): Promise<RoomStatusResponse> {
  const resp = await fetch(`/api/rooms/${encodeURIComponent(pin)}`, { cache: 'no-store' });
  let parsedJson: unknown = null;
  let validJson = false;
  try {
    parsedJson = await resp.json();
    validJson = Boolean(parsedJson && typeof parsedJson === 'object');
  } catch {
    validJson = false;
  }
  const data = (validJson ? parsedJson : {}) as Partial<RoomStatusResponse> & {
    code?: string;
    message?: string;
  };
  if (resp.status === 429) {
    const retryAfterHeader = Number(resp.headers.get('Retry-After'));
    return {
      exists: false,
      rateLimited: true,
      retryAfterSec: Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 ? retryAfterHeader : undefined,
      message: data.message,
    };
  }
  if (resp.status === 404 || resp.status === 400) {
    return { exists: false };
  }
  if (!resp.ok || !validJson || typeof data.exists !== 'boolean') {
    // Guard against captive portals or proxy errors returning HTTP 200 HTML instead of room JSON
    return {
      exists: false,
      networkError: true,
      message: data.message,
    };
  }
  return {
    ...data,
    exists: data.exists,
  };
}

export async function closeLiveRoom(
  pin: string,
  hostToken: string,
): Promise<{ ok: true; alreadyClosed: boolean }> {
  const resp = await fetch(`/api/rooms/${encodeURIComponent(pin)}/close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hostToken }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    wiped?: boolean;
    alreadyClosed?: boolean;
    code?: string;
    message?: string;
  };
  if (!resp.ok || !data.ok) {
    throw {
      status: resp.status,
      code: data.code ?? 'close_failed',
      message: data.message ?? `Máy chủ trả lỗi HTTP ${resp.status} khi đóng phòng.`,
    } satisfies ApiError;
  }
  return { ok: true, alreadyClosed: Boolean(data.alreadyClosed) };
}

export async function joinLiveRoom(
  pin: string,
  name: string,
  reconnect?: { playerId: string; playerToken: string },
): Promise<{ playerId: string; playerToken: string; playerName: string; title: string; reconnected: boolean }> {
  const resp = await fetch(`/api/rooms/${encodeURIComponent(pin)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      reconnectPlayerId: reconnect?.playerId,
      reconnectToken: reconnect?.playerToken,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    playerId?: string;
    playerToken?: string;
    playerName?: string;
    title?: string;
    reconnected?: boolean;
    code?: string;
    message?: string;
  };
  if (!resp.ok || !data.playerId || !data.playerToken) {
    const isWafChallenge = resp.status === 403 && Boolean(resp.headers.get('cf-mitigated'));
    const isRateLimited = resp.status === 429;
    throw {
      status: resp.status,
      code: data.code ?? (isWafChallenge ? 'waf_challenge' : isRateLimited ? 'rate_limited' : 'join_failed'),
      message:
        data.message ??
        (isWafChallenge
          ? 'Trình duyệt hoặc mạng hiện tại bị bộ lọc chống bot tạm chặn. Em hãy mở trực tiếp bằng Chrome/Safari hoặc báo thầy/cô.'
          : isRateLimited
            ? 'Mạng lớp đang có nhiều lượt vào phòng cùng lúc. Em đợi vài giây rồi bấm Tham gia lại nhé.'
            : 'Không thể vào phòng. Vui lòng kiểm tra lại mã PIN.'),
    } satisfies ApiError;
  }
  return {
    playerId: data.playerId,
    playerToken: data.playerToken,
    playerName: data.playerName ?? name,
    title: data.title ?? '',
    reconnected: Boolean(data.reconnected),
  };
}

export function buildRoomWsUrl(pin: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/${encodeURIComponent(pin)}`;
}
