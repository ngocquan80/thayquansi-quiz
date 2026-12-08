// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Offline SVG QR code rendered via safe data URL (zero external API, zero innerHTML).

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrCodeSvg({ value, size = 210, label }: { value: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: 'svg',
      margin: 2,
      width: size,
      color: { dark: '#122031', light: '#FFFFFF' },
      errorCorrectionLevel: 'M',
    })
      .then((svg) => {
        if (!active) return;
        setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      })
      .catch(() => {
        if (active) setSrc('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!src) {
    return (
      <div className="qr-placeholder" style={{ width: size, height: size }}>
        Đang tạo mã QR...
      </div>
    );
  }
  return <img src={src} width={size} height={size} alt={label} className="qr-img" />;
}
