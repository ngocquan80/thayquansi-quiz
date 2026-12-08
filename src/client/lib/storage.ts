// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Local-only IndexedDB deck store (100% stays on the teacher's browser).

import type { QuizDeck } from '../../shared/types';

const DB_NAME = 'thayquansi_quiz_local';
const DB_VERSION = 1;
const STORE_NAME = 'decks';
const LS_FALLBACK_KEY = 'thayquansi_quiz_decks_v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('No IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB open failed'));
  });
}

export async function loadLocalDecks(): Promise<QuizDeck[]> {
  try {
    const db = await openDb();
    return await new Promise<QuizDeck[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = (req.result as QuizDeck[]) ?? [];
        items.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as QuizDeck[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
}

export async function saveLocalDeck(deck: QuizDeck): Promise<void> {
  const updated: QuizDeck = { ...deck, updated_at: new Date().toISOString() };
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(updated);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = await loadLocalDecks();
    const next = [updated, ...existing.filter((d) => d.id !== updated.id)];
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(next));
  }
}

export async function deleteLocalDeck(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = await loadLocalDecks();
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(existing.filter((d) => d.id !== id)));
  }
}

export function saveHostSession(pin: string, hostToken: string, title: string): void {
  try {
    sessionStorage.setItem(`tqs_host_${pin}`, JSON.stringify({ pin, hostToken, title }));
  } catch {
    // ignore storage quota errors
  }
}

export function loadHostSession(pin: string): { pin: string; hostToken: string; title: string } | null {
  try {
    const raw = sessionStorage.getItem(`tqs_host_${pin}`);
    if (!raw) return null;
    const obj = JSON.parse(raw) as { pin?: string; hostToken?: string; title?: string };
    if (obj.pin === pin && typeof obj.hostToken === 'string') {
      return { pin, hostToken: obj.hostToken, title: obj.title ?? '' };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearHostSession(pin: string): void {
  try {
    sessionStorage.removeItem(`tqs_host_${pin}`);
  } catch {
    // ignore
  }
}

export interface PlayerSession {
  pin: string;
  playerId: string;
  playerToken: string;
  playerName: string;
  title: string;
}

export function savePlayerSession(session: PlayerSession): void {
  try {
    sessionStorage.setItem(`tqs_player_${session.pin}`, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function loadPlayerSession(pin: string): PlayerSession | null {
  try {
    const raw = sessionStorage.getItem(`tqs_player_${pin}`);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<PlayerSession>;
    if (s.pin === pin && s.playerId && s.playerToken && s.playerName) {
      return s as PlayerSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPlayerSession(pin: string): void {
  try {
    sessionStorage.removeItem(`tqs_player_${pin}`);
  } catch {
    // ignore
  }
}
