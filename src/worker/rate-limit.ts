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

  private async resolveKey(rawIp: string): Promise<string> {
    if (!this.salt) {
      this.salt = randomTokenHex(16);
    }
    return (await sha256Hex(`${this.salt}:${rawIp}`)).slice(0, 24);
  }

  private evictIfNeeded(key: string, cutoff: number): void {
    if (this.buckets.size < this.maxKeys || this.buckets.has(key)) return;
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

  /**
   * Read-only check against the bucket without consuming a hit.
   */
  async peek(rawIp: string, now = Date.now()): Promise<{ allowed: boolean; retryAfterSec: number }> {
    if (!this.salt || this.buckets.size === 0) {
      return { allowed: true, retryAfterSec: 0 };
    }
    const key = await this.resolveKey(rawIp);
    const bucket = this.buckets.get(key);
    if (!bucket) return { allowed: true, retryAfterSec: 0 };

    const cutoff = now - this.windowMs;
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length === 0) {
      this.buckets.delete(key);
      return { allowed: true, retryAfterSec: 0 };
    }
    if (bucket.timestamps.length >= this.maxHits) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  /**
   * Records a hit into the bucket (used for 404 miss accounting).
   */
  async record(rawIp: string, now = Date.now()): Promise<void> {
    const key = await this.resolveKey(rawIp);
    const cutoff = now - this.windowMs;
    this.evictIfNeeded(key, cutoff);

    const bucket = this.buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    bucket.timestamps.push(now);
    this.buckets.set(key, bucket);
  }

  /**
   * Clears the recorded bucket for a client IP (e.g., after a successful login).
   */
  async clear(rawIp: string): Promise<void> {
    if (!this.salt || this.buckets.size === 0) return;
    const key = await this.resolveKey(rawIp);
    this.buckets.delete(key);
  }

  async allow(rawIp: string, now = Date.now()): Promise<{ allowed: boolean; retryAfterSec: number }> {
    const key = await this.resolveKey(rawIp);
    const cutoff = now - this.windowMs;
    this.evictIfNeeded(key, cutoff);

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
