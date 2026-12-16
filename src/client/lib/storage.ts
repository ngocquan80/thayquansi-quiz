// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
// Local-only IndexedDB deck store (100% stays on the teacher's browser).

import type { QuizDeck } from '../../shared/types';
import type { OfflineSessionSnapshot } from '../views/OfflineClassroomView';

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

export type EditorDraftTab = 'visual' | 'paste' | 'excel' | 'export';

interface EditorDraftMeta {
  deckId: string;
  tab: EditorDraftTab;
  activeIdx: number;
  pasteText: string;
  isDirty: boolean;
}

export interface LoadedEditorDraft extends EditorDraftMeta {
  deck: QuizDeck | null;
}

const EDITOR_DRAFT_META_KEY = 'tqs_editor_draft_meta_v1';
const EDITOR_DRAFT_DECK_KEY = 'tqs_editor_draft_deck_v1';

export function saveEditorDraft(draft: {
  deck: QuizDeck;
  tab: EditorDraftTab;
  activeIdx: number;
  pasteText: string;
  isDirty: boolean;
}): void {
  const meta: EditorDraftMeta = {
    deckId: draft.deck.id,
    tab: draft.tab,
    activeIdx: draft.activeIdx,
    pasteText: draft.pasteText.slice(0, 200_000),
    isDirty: draft.isDirty,
  };
  try {
    sessionStorage.setItem(EDITOR_DRAFT_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore metadata storage errors
  }
  try {
    sessionStorage.setItem(EDITOR_DRAFT_DECK_KEY, JSON.stringify(draft.deck));
  } catch {
    // Remove potentially stale deck if an image-heavy deck exceeds sessionStorage quota
    try {
      sessionStorage.removeItem(EDITOR_DRAFT_DECK_KEY);
    } catch {
      // ignore
    }
  }
}

export function loadEditorDraft(): LoadedEditorDraft | null {
  try {
    const rawMeta = sessionStorage.getItem(EDITOR_DRAFT_META_KEY);
    if (!rawMeta) return null;
    const meta = JSON.parse(rawMeta) as Partial<EditorDraftMeta>;
    if (!meta.deckId) return null;
    const validTab: EditorDraftTab =
      meta.tab === 'paste' || meta.tab === 'excel' || meta.tab === 'export' ? meta.tab : 'visual';
    let deck: QuizDeck | null = null;
    const rawDeck = sessionStorage.getItem(EDITOR_DRAFT_DECK_KEY);
    if (rawDeck) {
      try {
        const parsed = JSON.parse(rawDeck) as Partial<QuizDeck>;
        if (parsed && parsed.id === meta.deckId && Array.isArray(parsed.questions)) {
          deck = parsed as QuizDeck;
        }
      } catch {
        deck = null;
      }
    }
    return {
      deckId: meta.deckId,
      tab: validTab,
      activeIdx: typeof meta.activeIdx === 'number' && meta.activeIdx >= 0 ? Math.floor(meta.activeIdx) : 0,
      pasteText: typeof meta.pasteText === 'string' ? meta.pasteText : '',
      isDirty: meta.isDirty === true,
      deck,
    };
  } catch {
    return null;
  }
}

export function clearEditorDraft(): void {
  try {
    sessionStorage.removeItem(EDITOR_DRAFT_META_KEY);
    sessionStorage.removeItem(EDITOR_DRAFT_DECK_KEY);
  } catch {
    // ignore
  }
}

const OFFLINE_DECK_KEY = 'tqs_offline_deck_v1';
const OFFLINE_STATE_KEY = 'tqs_offline_state_v1';

interface StoredOfflineState {
  deckId: string;
  state: OfflineSessionSnapshot;
}

export interface LoadedOfflineSession {
  deckId: string;
  deck: QuizDeck | null;
  state: OfflineSessionSnapshot;
}

export function saveOfflineDeck(deck: QuizDeck): void {
  try {
    sessionStorage.setItem(OFFLINE_DECK_KEY, JSON.stringify(deck));
  } catch {
    try {
      sessionStorage.removeItem(OFFLINE_DECK_KEY);
    } catch {
      // ignore
    }
  }
}

export function saveOfflineState(deckId: string, state: OfflineSessionSnapshot): void {
  try {
    const payload: StoredOfflineState = { deckId, state };
    sessionStorage.setItem(OFFLINE_STATE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function loadOfflineSession(): LoadedOfflineSession | null {
  try {
    const rawState = sessionStorage.getItem(OFFLINE_STATE_KEY);
    if (!rawState) return null;
    const parsed = JSON.parse(rawState) as Partial<StoredOfflineState>;
    if (!parsed.deckId || !parsed.state) return null;
    const st = parsed.state;
    const mode = st.mode === 'practice' ? 'practice' : 'projector';
    const state: OfflineSessionSnapshot = {
      mode,
      qIdx: typeof st.qIdx === 'number' && st.qIdx >= 0 ? Math.floor(st.qIdx) : 0,
      teams: Array.isArray(st.teams) ? st.teams : [],
      practiceResults:
        st.practiceResults && typeof st.practiceResults === 'object' ? st.practiceResults : {},
      finished: st.finished === true,
    };
    let deck: QuizDeck | null = null;
    const rawDeck = sessionStorage.getItem(OFFLINE_DECK_KEY);
    if (rawDeck) {
      try {
        const d = JSON.parse(rawDeck) as Partial<QuizDeck>;
        if (d && d.id === parsed.deckId && Array.isArray(d.questions)) {
          deck = d as QuizDeck;
        }
      } catch {
        deck = null;
      }
    }
    return { deckId: parsed.deckId, deck, state };
  } catch {
    return null;
  }
}

export function clearOfflineSession(): void {
  try {
    sessionStorage.removeItem(OFFLINE_DECK_KEY);
    sessionStorage.removeItem(OFFLINE_STATE_KEY);
  } catch {
    // ignore
  }
}
