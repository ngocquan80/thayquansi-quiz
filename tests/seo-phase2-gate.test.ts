// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from 'vitest';
import indexHtmlRaw from '../index.html?raw';
import headersRaw from '../public/_headers?raw';
import publicChangesRaw from '../public/CHANGES_THAYQUANSI.md?raw';
import robotsTxtRaw from '../public/robots.txt?raw';
import sitemapXmlRaw from '../public/sitemap.xml?raw';
import rootChangesRaw from '../CHANGES_THAYQUANSI.md?raw';
import appTsxRaw from '../src/client/App.tsx?raw';
import workerIndexRaw from '../src/worker/index.ts?raw';
import roomDoRaw from '../src/worker/room-do.ts?raw';
import wranglerRaw from '../wrangler.jsonc?raw';
import { LIMITS } from '../src/shared/types';
import {
  HTML_CONTENT_SECURITY_POLICY,
  handleSeoOrSpaRequest,
  isValidSpaSubRoute,
} from '../src/worker/seo';

const FORBIDDEN_DUAL_TITLE_RE =
  /giáo viên vật lí\s*[–—&-]\s*công nghệ|gv vật lí\s*[–—&-]\s*công nghệ/i;

describe('Phase 2 SEO & Compliance Gate Contract (5 Hard Conditions)', () => {
  it('Condition 1: index.html has semantic landing HTML, canonical, OG 1200x630, Brand Lock, and valid JSON-LD', () => {
    // Default fail-closed robots meta + Drafting Paper v3 Blueprint Ink theme_color
    expect(indexHtmlRaw).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(indexHtmlRaw).toContain('<meta name="theme-color" content="#124E96" />');

    // Canonical & Open Graph
    expect(indexHtmlRaw).toContain('<link rel="canonical" href="https://quiz.thayquansi.id.vn/" />');
    expect(indexHtmlRaw).toContain('<meta property="og:image" content="https://quiz.thayquansi.id.vn/og-quiz-0d.png" />');
    expect(indexHtmlRaw).toContain('<meta property="og:image:width" content="1200" />');
    expect(indexHtmlRaw).toContain('<meta property="og:image:height" content="630" />');

    // Title & meta description bounds
    const titleMatch = /<title>([^<]+)<\/title>/.exec(indexHtmlRaw);
    expect(titleMatch?.[1]).toBeTruthy();
    const titleDecoded = titleMatch![1]!.replaceAll('&amp;', '&');
    expect(titleDecoded.length).toBeLessThanOrEqual(60);

    const descMatch = /<meta\s+name="description"\s+content="([^"]+)"/.exec(indexHtmlRaw);
    expect(descMatch?.[1]).toBeTruthy();
    expect(descMatch![1]!.length).toBeGreaterThanOrEqual(120);
    expect(descMatch![1]!.length).toBeLessThanOrEqual(155);

    // Semantic landing HTML & strict Brand Lock
    expect(indexHtmlRaw).toContain('<h1>Trò chơi Trắc nghiệm lớp học 0đ không tài khoản</h1>');
    expect(indexHtmlRaw).toContain('Thầy Nguyễn Ngọc Quân, Giáo viên Vật lí');
    expect(indexHtmlRaw).toContain('Trường THPT Phước Kiển');
    expect(indexHtmlRaw).not.toMatch(FORBIDDEN_DUAL_TITLE_RE);
    expect(indexHtmlRaw).not.toMatch(/\sstyle=/i);

    // JSON-LD WebApplication (0 VND, isAccessibleForFree: true) + Person (@id Hub)
    const ldMatch = /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(indexHtmlRaw);
    expect(ldMatch?.[1]).toBeTruthy();
    const ld = JSON.parse(ldMatch![1]!) as {
      '@context': string;
      '@graph': Array<Record<string, unknown>>;
    };
    expect(ld['@context']).toBe('https://schema.org');
    const person = ld['@graph'].find((n) => n['@type'] === 'Person');
    const webApp = ld['@graph'].find((n) => n['@type'] === 'WebApplication');
    expect(person?.['@id']).toBe('https://thayquansi.id.vn/#author');
    expect(person?.jobTitle).toBe('Giáo viên Vật lí');
    expect(webApp?.url).toBe('https://quiz.thayquansi.id.vn/');
    expect(webApp?.isAccessibleForFree).toBe(true);
    expect(webApp?.offers).toEqual({
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'VND',
    });
    expect(webApp?.author).toEqual({ '@id': 'https://thayquansi.id.vn/#author' });
  });

  it('Condition 2: public/sitemap.xml contains ONLY root `/` and wrangler disables SPA Soft-200 fallback', () => {
    const locs = [...sitemapXmlRaw.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(['https://quiz.thayquansi.id.vn/']);
    expect(wranglerRaw).toContain('"not_found_handling": "none"');
    expect(wranglerRaw).toContain('"run_worker_first": ["/", "/index.html", "/api/*", "/ws/*"]');
  });

  it('Condition 3: public/CHANGES_THAYQUANSI.md matches root, keeps exact CSP, and locks noindex on legal files', () => {
    expect(publicChangesRaw).toBe(rootChangesRaw);
    expect(headersRaw).toContain(`Content-Security-Policy: ${HTML_CONTENT_SECURITY_POLICY}`);
    expect(headersRaw).toMatch(/\/CHANGES_THAYQUANSI\.md[\s\S]*X-Robots-Tag:\s*noindex,\s*nofollow/);
    expect(headersRaw).toMatch(/\/LICENSE\.txt[\s\S]*X-Robots-Tag:\s*noindex,\s*nofollow/);
  });

  it('Condition 4: Worker locks permanent noindex on all sub-routes, returns true 404 on unknown paths, and preserves invariants', async () => {
    const fetchRootHtml = async () =>
      new Response(indexHtmlRaw, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });

    // Pilot mode (`robotsNoindex: true`): root `/` stays noindex, nofollow
    const rootPilot = await handleSeoOrSpaRequest(new Request('https://quiz.thayquansi.id.vn/'), {
      robotsNoindex: true,
      fetchRootHtml,
    });
    expect(rootPilot.status).toBe(200);
    expect(rootPilot.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(rootPilot.headers.get('Content-Security-Policy')).toBe(HTML_CONTENT_SECURITY_POLICY);
    const rootPilotBody = await rootPilot.text();
    expect(rootPilotBody).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(rootPilotBody).toContain('<link rel="canonical" href="https://quiz.thayquansi.id.vn/" />');

    // Phase 2 simulation (`robotsNoindex: false`): ONLY `/` switches to index, follow
    const rootPhase2 = await handleSeoOrSpaRequest(new Request('https://quiz.thayquansi.id.vn/'), {
      robotsNoindex: false,
      fetchRootHtml,
    });
    expect(rootPhase2.status).toBe(200);
    expect(rootPhase2.headers.get('X-Robots-Tag')).toBeNull();
    expect(rootPhase2.headers.get('Content-Security-Policy')).toBe(HTML_CONTENT_SECURITY_POLICY);
    const rootPhase2Body = await rootPhase2.text();
    expect(rootPhase2Body).toContain('<meta name="robots" content="index, follow" />');
    expect(rootPhase2Body).toContain('<link rel="canonical" href="https://quiz.thayquansi.id.vn/" />');
    expect(rootPhase2Body).toContain('application/ld+json');

    // /index.html redirects 301 -> `/` with noindex
    const idxRes = await handleSeoOrSpaRequest(new Request('https://quiz.thayquansi.id.vn/index.html'), {
      robotsNoindex: false,
      fetchRootHtml,
    });
    expect(idxRes.status).toBe(301);
    expect(idxRes.headers.get('Location')).toBe('/');
    expect(idxRes.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');

    // Every functional SPA sub-route stays PERMANENTLY noindex, nofollow even when robotsNoindex=false
    for (const subPath of ['/vao', '/vao?pin=482910', '/join', '/phong/482910', '/soan', '/offline']) {
      const res = await handleSeoOrSpaRequest(new Request(`https://quiz.thayquansi.id.vn${subPath}`), {
        robotsNoindex: false,
        fetchRootHtml,
      });
      expect(res.status, subPath).toBe(200);
      expect(res.headers.get('X-Robots-Tag'), subPath).toBe('noindex, nofollow');
      expect(res.headers.get('Content-Security-Policy'), subPath).toBe(HTML_CONTENT_SECURITY_POLICY);
      const html = await res.text();
      expect(html, subPath).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(html, subPath).not.toContain('rel="canonical"');
      expect(html, subPath).not.toContain('application/ld+json');
    }

    // Unknown routes return TRUE HTTP 404 (zero Soft-200)
    for (const unknownPath of ['/khong-ton-tai', '/phong/abc', '/phong/12345', '/vao/spam', '/wp-admin']) {
      expect(isValidSpaSubRoute(unknownPath), unknownPath).toBe(false);
      const res = await handleSeoOrSpaRequest(new Request(`https://quiz.thayquansi.id.vn${unknownPath}`), {
        robotsNoindex: false,
        fetchRootHtml,
      });
      expect(res.status, unknownPath).toBe(404);
      expect(res.headers.get('X-Robots-Tag'), unknownPath).toBe('noindex, nofollow');
      expect(res.headers.get('Content-Security-Policy'), unknownPath).toBe(HTML_CONTENT_SECURITY_POLICY);
      const html = await res.text();
      expect(html, unknownPath).toContain('<meta name="robots" content="noindex, nofollow" />');
    }

    // API & WS routes keep permanent noindex in Worker & QuizRoomDO
    expect(workerIndexRaw).toContain('const LOCKED_SUBROUTE_NOINDEX = true;');
    expect(roomDoRaw).toContain('buildSecurityHeaders(true, false)');

    // Client cold-load routing (`readInitialRoute`) & product invariants preserved
    expect(appTsxRaw).toContain("if (path.startsWith('/vao') || path.startsWith('/join'))");
    expect(appTsxRaw).toContain('const hostMatch = /^\\/phong\\/(\\d{6})/.exec(path);');
    expect(LIMITS.MAX_PLAYERS_PER_ROOM).toBe(60);
    expect(LIMITS.ROOM_IDLE_TTL_MS).toBe(120 * 60 * 1000);
  });

  it('Condition 5: Pilot safety lock stays active (ROBOTS_NOINDEX="true" & robots.txt Disallow: /)', () => {
    expect(wranglerRaw).toContain('"APP_ENV": "pilot"');
    expect(wranglerRaw).toContain('"ROBOTS_NOINDEX": "true"');
    expect(robotsTxtRaw.trim()).toBe('User-agent: *\nDisallow: /');
  });
});
