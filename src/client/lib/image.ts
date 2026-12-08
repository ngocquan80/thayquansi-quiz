// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Client-side safe image validator & automatic WebP compressor (blocks SVG).

import { detectSafeImageMime } from '../../shared/cqa';
import { LIMITS } from '../../shared/types';

export interface CompressedImageResult {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return dataUrl.length;
  const b64 = dataUrl.slice(comma + 1);
  return Math.floor((b64.length * 3) / 4);
}

export async function compressImageFileToWebp(file: File): Promise<CompressedImageResult> {
  if (file.size > LIMITS.MAX_IMPORT_IMAGE_BYTES) {
    throw new Error('Ảnh gốc quá lớn (tối đa 10 MiB). Vui lòng chọn ảnh nhẹ hơn.');
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  const detectedMime = detectSafeImageMime(buf);
  if (!detectedMime) {
    throw new Error('Chỉ hỗ trợ ảnh JPEG, PNG, WebP hoặc GIF hợp lệ (không nhận SVG/HTML vì an toàn).');
  }

  const blob = new Blob([buf], { type: detectedMime });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc dữ liệu hình ảnh.'));
      el.src = objectUrl;
    });

    const maxDim = 1280;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxDim || height > maxDim) {
      const scale = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ nén ảnh Canvas.');
    }

    // Try WebP first, fall back to JPEG if browser encodes PNG instead of WebP
    let currentW = width;
    let currentH = height;
    const qualities = [0.82, 0.72, 0.6, 0.48, 0.36];
    let bestDataUrl = '';
    let bestBytes = Infinity;

    for (let shrink = 0; shrink < 3; shrink++) {
      canvas.width = currentW;
      canvas.height = currentH;
      // White background prevents ugly dark transparent PNG edges on projectors
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, currentW, currentH);
      ctx.drawImage(img, 0, 0, currentW, currentH);

      for (const q of qualities) {
        let candidate = canvas.toDataURL('image/webp', q);
        if (!candidate.startsWith('data:image/webp;base64,')) {
          candidate = canvas.toDataURL('image/jpeg', q);
        }
        const sz = estimateDataUrlBytes(candidate);
        if (sz < bestBytes) {
          bestBytes = sz;
          bestDataUrl = candidate;
        }
        if (sz <= LIMITS.MAX_SINGLE_IMAGE_BYTES - 10_240) {
          return {
            dataUrl: candidate,
            originalBytes: file.size,
            compressedBytes: sz,
            width: currentW,
            height: currentH,
          };
        }
      }
      currentW = Math.max(320, Math.round(currentW * 0.72));
      currentH = Math.max(240, Math.round(currentH * 0.72));
    }

    if (bestBytes > LIMITS.MAX_SINGLE_IMAGE_BYTES) {
      throw new Error('Ảnh quá chi tiết, sau nén vẫn vượt 250 KiB. Vui lòng cắt gọn ảnh trước khi tải lên.');
    }
    return {
      dataUrl: bestDataUrl,
      originalBytes: file.size,
      compressedBytes: bestBytes,
      width: currentW,
      height: currentH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressDeckImagesIfNeeded(dataUrl: string): Promise<string> {
  const est = estimateDataUrlBytes(dataUrl);
  if (est <= LIMITS.MAX_SINGLE_IMAGE_BYTES - 8192) return dataUrl;
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  const file = new File([blob], 'imported.img', { type: blob.type });
  const compressed = await compressImageFileToWebp(file);
  return compressed.dataUrl;
}
