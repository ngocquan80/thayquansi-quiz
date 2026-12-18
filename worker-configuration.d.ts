// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Global Worker Env declaration (kept in sync with wrangler.jsonc via `npm run cf:types`).

import type { QuizRoomDO } from './src/worker/room-do';

declare global {
  interface Env {
    ASSETS: Fetcher;
    QUIZ_ROOM: DurableObjectNamespace<QuizRoomDO>;
    APP_ENV: string;
    ROBOTS_NOINDEX: string;
    ACCESS_GATE: string;
    SOURCE_REPO_URL: string;
    TURNSTILE_SITE_KEY: string;
    TURNSTILE_HOSTNAMES: string;
    TURNSTILE_DEV_BYPASS: string;
    TURNSTILE_SECRET?: string;
    QUIZ_GATE_PASSWORD?: string;
    QUIZ_SESSION_SECRET?: string;
  }
}

export {};
