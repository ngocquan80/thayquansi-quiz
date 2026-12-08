// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

const HEX_CHARS = '0123456789abcdef';

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    out += HEX_CHARS[b >> 4]! + HEX_CHARS[b & 0x0f]!;
  }
  return out;
}

export function randomTokenHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Generates a cryptographically uniform 6-digit PIN (100000..999999) via rejection sampling.
 */
export function generateRoomPin(): string {
  const range = 900_000;
  const maxUnbiased = Math.floor(0xffffffff / range) * range;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    const val = buf[0]!;
    if (val < maxUnbiased) {
      return String(100_000 + (val % range));
    }
  }
}

/**
 * Cryptographic Fisher-Yates shuffle returning a new array.
 */
export function cryptoShuffle<T>(items: readonly T[]): T[] {
  const arr = [...items];
  const buf = new Uint32Array(1);
  for (let i = arr.length - 1; i > 0; i--) {
    const span = i + 1;
    const limit = Math.floor(0xffffffff / span) * span;
    let r = 0;
    do {
      crypto.getRandomValues(buf);
      r = buf[0]!;
    } while (r >= limit);
    const j = r % span;
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: ArrayBufferView, y: ArrayBufferView) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(ab, bb);
  }
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i]! ^ bb[i]!;
  }
  return diff === 0;
}

export function buildSecurityHeaders(robotsNoindex: boolean, isApi = false): Headers {
  const h = new Headers();
  if (robotsNoindex) {
    h.set('X-Robots-Tag', 'noindex, nofollow');
  }
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('X-Frame-Options', 'DENY');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (isApi) {
    h.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    h.set('Content-Type', 'application/json; charset=utf-8');
    h.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  }
  return h;
}

export function jsonResponse(
  body: unknown,
  status: number,
  robotsNoindex: boolean,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = buildSecurityHeaders(robotsNoindex, true);
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Dữ liệu gửi lên vượt quá giới hạn ${(maxBytes / (1024 * 1024)).toFixed(1)} MiB.`);
    this.name = 'PayloadTooLargeError';
  }
}

/**
 * Streams request body with strict byte cap to avoid unbounded Worker memory buffering.
 */
export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }
  if (!request.body) {
    throw new SyntaxError('Thiếu nội dung JSON.');
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(merged));
}

export function isValidPin(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

export function checkSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser / same-origin clients omitting Origin
  try {
    const reqUrl = new URL(request.url);
    const origUrl = new URL(origin);
    return origUrl.origin === reqUrl.origin;
  } catch {
    return false;
  }
}

/**
 * Structured non-PII observability logger (never logs names, questions, answers, IPs, or tokens).
 */
export function logEvent(
  event: string,
  meta: Record<string, string | number | boolean | null> = {},
): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      event,
      ...meta,
    }),
  );
}
