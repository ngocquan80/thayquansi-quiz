// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Static security, asset size, and MPL-2.0 / license check script.

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');
const MAX_ASSET_BYTES = 25 * 1024 * 1024;

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const errors = [];

// 1. Forbidden source patterns
const srcFiles = walk(SRC_DIR).filter(
  (f) => /\.(ts|tsx|js|mjs|css)$/.test(f) && !f.includes(`${path.sep}upstream${path.sep}`),
);

const forbiddenAll = [
  { re: /dangerouslySetInnerHTML/, msg: 'Forbidden dangerouslySetInnerHTML' },
  { re: /\.\s*innerHTML\s*=/, msg: 'Forbidden innerHTML assignment' },
  { re: /\.\s*outerHTML\s*=/, msg: 'Forbidden outerHTML assignment' },
  { re: /document\.write\s*\(/, msg: 'Forbidden document.write' },
  { re: /\beval\s*\(/, msg: 'Forbidden eval()' },
  { re: /new\s+Function\s*\(/, msg: 'Forbidden new Function()' },
  { re: /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/, msg: 'Forbidden external CDN reference' },
  { re: /cloudflareinsights\.com|googletagmanager\.com|google-analytics\.com/, msg: 'Forbidden analytics/tracker reference' },
];

for (const file of srcFiles) {
  const rel = path.relative(ROOT, file);
  const content = fs.readFileSync(file, 'utf8');
  if (!content.includes('SPDX-License-Identifier: MPL-2.0')) {
    errors.push(`${rel}: Missing SPDX-License-Identifier: MPL-2.0 header`);
  }
  for (const rule of forbiddenAll) {
    if (rule.re.test(content)) {
      errors.push(`${rel}: ${rule.msg}`);
    }
  }
  if (rel.startsWith(`src${path.sep}worker${path.sep}`) && /\bMath\.random\s*\(/.test(content)) {
    errors.push(`${rel}: Math.random() forbidden in Worker (use crypto.getRandomValues)`);
  }
}

// 2. Check required MPL-2.0 files
for (const reqFile of ['LICENSE', 'public/LICENSE.txt', 'CHANGES_THAYQUANSI.md', 'public/CHANGES_THAYQUANSI.md']) {
  if (!fs.existsSync(path.join(ROOT, reqFile))) {
    errors.push(`Missing required compliance file: ${reqFile}`);
  }
}
if (
  fs.existsSync(path.join(ROOT, 'CHANGES_THAYQUANSI.md')) &&
  fs.existsSync(path.join(ROOT, 'public/CHANGES_THAYQUANSI.md'))
) {
  const rootChanges = fs.readFileSync(path.join(ROOT, 'CHANGES_THAYQUANSI.md'));
  const pubChanges = fs.readFileSync(path.join(ROOT, 'public/CHANGES_THAYQUANSI.md'));
  if (!rootChanges.equals(pubChanges)) {
    errors.push('public/CHANGES_THAYQUANSI.md does not match root CHANGES_THAYQUANSI.md');
  }
}

// 3. Check dist/ asset limits & forbidden bundles
let distCount = 0;
let distTotal = 0;
let maxFile = { rel: '', size: 0 };
if (fs.existsSync(DIST_DIR)) {
  const distFiles = walk(DIST_DIR);
  distCount = distFiles.length;
  for (const file of distFiles) {
    const stat = fs.statSync(file);
    distTotal += stat.size;
    const rel = path.relative(DIST_DIR, file);
    if (stat.size > maxFile.size) maxFile = { rel, size: stat.size };
    if (stat.size > MAX_ASSET_BYTES) {
      errors.push(`dist/${rel}: exceeds 25 MiB (${stat.size} bytes)`);
    }
    if (/classquiz_en\.json/i.test(rel)) {
      errors.push(`dist/${rel}: English upstream locale must not be bundled`);
    }
  }
  if (!fs.existsSync(path.join(DIST_DIR, 'LICENSE.txt'))) {
    errors.push('dist/LICENSE.txt missing');
  }
  if (!fs.existsSync(path.join(DIST_DIR, 'CHANGES_THAYQUANSI.md'))) {
    errors.push('dist/CHANGES_THAYQUANSI.md missing');
  }
  if (!fs.existsSync(path.join(DIST_DIR, 'sitemap.xml'))) {
    errors.push('dist/sitemap.xml missing');
  }
  if (!fs.existsSync(path.join(DIST_DIR, 'og-quiz-0d.png'))) {
    errors.push('dist/og-quiz-0d.png missing');
  } else {
    const pngBuf = fs.readFileSync(path.join(DIST_DIR, 'og-quiz-0d.png'));
    const validPng =
      pngBuf.length >= 24 &&
      pngBuf[0] === 0x89 &&
      pngBuf[1] === 0x50 &&
      pngBuf[2] === 0x4e &&
      pngBuf[3] === 0x47;
    if (!validPng) {
      errors.push('dist/og-quiz-0d.png is not a valid PNG file');
    } else {
      const width = pngBuf.readUInt32BE(16);
      const height = pngBuf.readUInt32BE(20);
      if (width !== 1200 || height !== 630) {
        errors.push(`dist/og-quiz-0d.png dimensions must be 1200x630 (got ${width}x${height})`);
      }
    }
  }
  if (!fs.existsSync(path.join(DIST_DIR, '_headers'))) {
    errors.push('dist/_headers missing');
  }
}

// 4. Inspect non-dev npm licenses in package-lock.json
const ALLOWED_LICENSES = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'OFL-1.1',
  'MPL-2.0',
  '0BSD',
  'CC0-1.0',
  'Unlicense',
  '(MIT OR CC0-1.0)',
  '(WTFPL OR MIT)',
  'BlueOak-1.0.0',
  '(MIT OR GPL-3.0-or-later)',
  '(MIT AND Zlib)',
]);
let prodPkgCount = 0;
const lockPath = path.join(ROOT, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  for (const [pkgPath, meta] of Object.entries(lock.packages ?? {})) {
    if (!pkgPath || meta.dev) continue;
    prodPkgCount++;
    const lic = meta.license;
    if (lic && !ALLOWED_LICENSES.has(lic)) {
      errors.push(`Non-allowlisted prod dependency license: ${pkgPath} (${lic})`);
    }
  }
}

console.log(
  JSON.stringify(
    {
      srcFilesChecked: srcFiles.length,
      prodPackagesChecked: prodPkgCount,
      distFiles: distCount,
      distTotalBytes: distTotal,
      maxDistFile: maxFile,
      errorCount: errors.length,
      errors,
    },
    null,
    2,
  ),
);

if (errors.length > 0) {
  process.exit(1);
}
