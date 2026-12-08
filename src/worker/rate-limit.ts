// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
//
// In-isolate burst rate limiter keyed strictly on ephemeral salted SHA-256 hash
// (no raw IP addresses persisted). Complements global Cloudflare Turnstile protection.

import { randomTokenHex, sha256Hex } from './security';

interface Bucket {
  timestamps: number[];
}

export class EphemeralRateLimiter {
  private salt: string | null = null;
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxHits: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(maxHits = 12, windowMs = 10 * 60 * 1000, maxKeys = 512) {
    this.maxHits = maxHits;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  async allow(rawIp: string, now = Date.now()): Promise<{ allowed: boolean; retryAfterSec: number }> {
    if (!this.salt) {
      this.salt = randomTokenHex(16);
    }
    const key = (await sha256Hex(`${this.salt}:${rawIp}`)).slice(0, 24);
    const cutoff = now - this.windowMs;

    if (this.buckets.size >= this.maxKeys && !this.buckets.has(key)) {
      // Prune stale entries first
      for (const [k, b] of this.buckets) {
        const fresh = b.timestamps.filter((t) => t > cutoff);
        if (fresh.length === 0) this.buckets.delete(k);
        else b.timestamps = fresh;
      }
      if (this.buckets.size >= this.maxKeys) {
        const firstKey = this.buckets.keys().next().value;
        if (firstKey) this.buckets.delete(firstKey);
      }
    }

    const bucket = this.buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= this.maxHits) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(key, bucket);
      return { allowed: false, retryAfterSec };
    }

    bucket.timestamps.push(now);
    this.buckets.set(key, bucket);
    return { allowed: true, retryAfterSec: 0 };
  }
}
