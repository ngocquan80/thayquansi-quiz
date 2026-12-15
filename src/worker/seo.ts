// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { buildSecurityHeaders } from './security';

/**
 * Exact CSP policy kept identical to public/_headers (never weakened or modified).
 */
export const HTML_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' wss: ws: blob: data:; frame-src https://challenges.cloudflare.com; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const VALID_STATIC_SPA_PATHS = new Set([
  '/vao',
  '/vao/',
  '/join',
  '/join/',
  '/soan',
  '/soan/',
  '/offline',
  '/offline/',
]);

const VALID_HOST_ROOM_PATH_RE = /^\/phong\/\d{6}\/?$/;
const META_ROBOTS_RE = /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i;
const LINK_CANONICAL_RE = /[ \t]*<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>\r?\n?/i;
const JSON_LD_SCRIPT_RE = /[ \t]*<script\s+type="application\/ld\+json">[\s\S]*?<\/script>\r?\n?/gi;

export function isValidSpaSubRoute(pathname: string): boolean {
  return VALID_STATIC_SPA_PATHS.has(pathname) || VALID_HOST_ROOM_PATH_RE.test(pathname);
}

export function buildHtmlSecurityHeaders(forceNoindex: boolean): Headers {
  const headers = buildSecurityHeaders(forceNoindex, false);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  headers.set('Content-Security-Policy', HTML_CONTENT_SECURITY_POLICY);
  return headers;
}

/**
 * Fail-closed HTML robots & metadata rewriting:
 * - Only exact `/` with `robotsNoindex === false` receives `index, follow` + canonical + JSON-LD.
 * - Pilot `/` (`robotsNoindex === true`) keeps `noindex, nofollow` while preserving semantic landing markup.
 * - All SPA sub-routes (`/vao`, `/join`, `/phong/:pin`, `/soan`, `/offline`) are permanently locked to
 *   `noindex, nofollow` and stripped of root canonical & landing JSON-LD.
 */
export function rewriteLandingHtmlForRoute(
  html: string,
  opts: { isRoot: boolean; robotsNoindex: boolean },
): string {
  const allowIndex = opts.isRoot && !opts.robotsNoindex;
  const robotsValue = allowIndex ? 'index, follow' : 'noindex, nofollow';

  let out = META_ROBOTS_RE.test(html)
    ? html.replace(META_ROBOTS_RE, `<meta name="robots" content="${robotsValue}" />`)
    : html.replace('</head>', `    <meta name="robots" content="${robotsValue}" />\n  </head>`);

  if (!opts.isRoot) {
    out = out.replace(LINK_CANONICAL_RE, '').replace(JSON_LD_SCRIPT_RE, '');
  }
  return out;
}

const NOT_FOUND_HTML = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>404 — Không tìm thấy trang | quiz.thayquansi.id.vn</title>
  </head>
  <body>
    <main>
      <h1>404 — Không tìm thấy trang</h1>
      <p>Đường dẫn này không tồn tại trên Trò chơi Trắc nghiệm lớp học 0đ.</p>
      <p><a href="/">← Quay về trang chủ quiz.thayquansi.id.vn</a></p>
    </main>
  </body>
</html>
`;

export function buildNotFoundHtmlResponse(method: string): Response {
  const headers = buildHtmlSecurityHeaders(true);
  return new Response(method === 'HEAD' ? null : NOT_FOUND_HTML, {
    status: 404,
    headers,
  });
}

/**
 * Pure non-API / non-WS request handler for `/` landing, valid SPA sub-routes, `/index.html` redirect,
 * and true HTTP 404 for unknown routes (zero Soft-200). Testable in Node/Vitest without cloudflare:workers.
 */
export async function handleSeoOrSpaRequest(
  request: Request,
  deps: {
    robotsNoindex: boolean;
    fetchRootHtml: (origin: string) => Promise<Response>;
  },
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const headers = buildSecurityHeaders(true, false);
    headers.set('Allow', 'GET, HEAD');
    return new Response('Method Not Allowed', { status: 405, headers });
  }

  if (url.pathname === '/index.html') {
    const headers = buildSecurityHeaders(true, false);
    headers.set('Location', '/');
    return new Response(null, { status: 301, headers });
  }

  const isRoot = url.pathname === '/';
  if (!isRoot && !isValidSpaSubRoute(url.pathname)) {
    return buildNotFoundHtmlResponse(request.method);
  }

  const assetRes = await deps.fetchRootHtml(url.origin);
  if (!assetRes.ok) {
    return new Response('Không thể nạp trang ứng dụng.', {
      status: 500,
      headers: buildSecurityHeaders(true, false),
    });
  }

  const rawHtml = await assetRes.text();
  const effectiveNoindex = isRoot ? deps.robotsNoindex : true;
  const html = rewriteLandingHtmlForRoute(rawHtml, { isRoot, robotsNoindex: effectiveNoindex });
  const headers = buildHtmlSecurityHeaders(effectiveNoindex);
  return new Response(request.method === 'HEAD' ? null : html, {
    status: 200,
    headers,
  });
}
